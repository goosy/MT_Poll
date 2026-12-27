// The PC side of the PLC test: a TCP proxy that takes every connection of the PLC
// and damages the responses on their way back.
//
// Usage: deno task server [first port, default 502]
//
//   PLC -- port 502..508 --> proxy -- 127.0.0.1 --> es-modbus
//
// es-modbus always answers normally. The mode of the port decides what the proxy
// does with a response. Every fault is a function in MODES; the connections and
// their polls are in test_plan.js.

import { connect, createServer } from 'node:net';
import { Buffer } from 'node:buffer';
import { Modbus_Server } from 'npm:es-modbus@0.3.2';
import {
    ADDRESS_WEIGHT, BASE_PORT, CONNECTIONS, DELAYED_UNIT, EXCEPTION_UNIT, INTERVAL,
    MEMORY_START, PAUSED_UNIT, SILENT_UNIT, UNIT_WEIGHT,
} from './test_plan.js';

const base_port = Number(Deno.args[0] ?? BASE_PORT);
const modbus_port = base_port - 1; // es-modbus, only on 127.0.0.1
const REPORT_TIME = 10000;         // time between two reports of the request counts (ms)
const DELAY = INTERVAL * 1.5;      // delay of DELAYED_UNIT (ms)

// ---- the Modbus server ----

let seq = 0;
const memory = new Map();
function read_registers(address, quantity, unit) {
    if (address >= MEMORY_START) {
        return Array.from({ length: quantity }, (_, k) => memory.get(address + k) ?? 0);
    }
    seq = (seq + 1) & 0xFFFF;
    return Array.from({ length: quantity }, (_, k) =>
        k === 0 ? seq : (seq + unit * UNIT_WEIGHT + (address + k) * ADDRESS_WEIGHT) & 0xFFFF);
}
const modbus = new Modbus_Server({
    get_holding_registers: read_registers,
    get_input_registers: read_registers,
    set_holding_register: (address, value) => memory.set(address, value),
}, { tcp: `127.0.0.1:${modbus_port}` });
modbus.on('error', error => {
    console.error(`es-modbus: ${error.message}`);
    Deno.exit(1);
});
modbus.on('handler_error', error => console.error('es-modbus:', error));

// ---- the faults ----
// A mode gets a normal response frame and the link to the PLC:
//   link.send(bytes, gap)     sends after everything sent before, and gap ms later
//   link.send_later(bytes, ms)  sends after ms, other responses may overtake it

const random = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
const unit_of = frame => frame[6];

let foreign_id = 0;
function foreign_frame(frame) {
    const foreign = Buffer.from(frame).fill(0xEE, 9);
    foreign_id = foreign_id % 999 + 1; // the polls use 1000 and up
    foreign.writeUInt16BE(foreign_id, 0);
    return foreign;
}

let garbage_countdown = 0;
function garbage() {
    const bytes = Buffer.from(Array.from({ length: random(1, 20) }, () => random(0, 255)));
    if (bytes.length > 2) bytes[2] |= 1; // the protocol of an MBAP header is 0
    return bytes;
}

// sends extra before the frame, either in the same write or on its own
function send_before(extra, frame, link) {
    if (random(0, 1)) {
        link.send(Buffer.concat([extra, frame]));
    } else {
        link.send(extra);
        link.send(frame, 20);
    }
}

const MODES = {
    normal: (frame, link) => link.send(frame),
    // the fault seen in the field: two responses in one receive
    duplicate: (frame, link) => link.send(Buffer.concat([frame, frame])),
    // 2 or 3 pieces, 200 ms in all at most, which is less than INTERVAL
    split(frame, link) {
        const cuts = Array.from({ length: random(1, 2) }, () => random(1, frame.length - 1));
        const ends = [...new Set(cuts), frame.length].sort((a, b) => a - b);
        let start = 0;
        for (const end of ends) {
            link.send(frame.subarray(start, end), start ? random(10, 100) : 0);
            start = end;
        }
    },
    foreign: (frame, link) => send_before(foreign_frame(frame), frame, link),
    // Before every 7th response: a few are lost, but no poll times out. 7 is not a multiple
    // of the 4 or 5 requests of a round, so the losses are spread over all polls.
    garbage(frame, link) {
        garbage_countdown = (garbage_countdown + 1) % 7;
        if (garbage_countdown) link.send(frame);
        else send_before(garbage(), frame, link);
    },
    faults(frame, link) {
        const unit = unit_of(frame);
        if (unit === EXCEPTION_UNIT) {
            const exception = Buffer.from([...frame.subarray(0, 4), 0, 3, unit, frame[7] | 0x80, 2]);
            link.send(exception);
        } else if (unit === DELAYED_UNIT) {
            link.send_later(frame, DELAY);
        } else {
            link.send(frame);
        }
    },
    paused: (frame, link) => link.send(frame),
};
const swallows = (mode, request) => mode === 'faults' && unit_of(request) === SILENT_UNIT;

// ---- the proxy ----

// calls on_frame for every whole MBAP frame of a TCP stream
function split_stream(on_frame) {
    let rest = Buffer.alloc(0);
    return chunk => {
        rest = Buffer.concat([rest, chunk]);
        while (rest.length >= 6) {
            const length = 6 + rest.readUInt16BE(4);
            if (rest.length < length) break;
            on_frame(rest.subarray(0, length));
            rest = rest.subarray(length);
        }
    };
}

function make_link(socket) {
    const write = bytes => socket.writable && socket.write(bytes);
    let queue = Promise.resolve();
    return {
        send(bytes, gap = 0) {
            queue = queue.then(async () => {
                if (gap) await new Promise(resolve => setTimeout(resolve, gap));
                write(bytes);
            });
        },
        send_later: (bytes, ms) => setTimeout(write, ms, bytes),
    };
}

const counts = CONNECTIONS.map(() => new Map()); // requests per connection and unit
let unexpected = 0;                              // requests of paused polls

function count_request(index, mode, unit) {
    counts[index].set(unit, (counts[index].get(unit) ?? 0) + 1);
    if (unit === PAUSED_UNIT || mode === 'paused') {
        unexpected++;
        console.error(`FAILED: request of a paused poll, port ${base_port + index}, unit ${unit}`);
    }
}

function listen({ mode }, index) {
    const port = base_port + index;
    const server = createServer(plc => {
        console.log(`${port} ${mode}: connected from ${plc.remoteAddress}`);
        const upstream = connect(modbus_port, '127.0.0.1');
        const link = make_link(plc);
        plc.setNoDelay(true); // every write is a segment of its own
        plc.on('data', split_stream(request => {
            count_request(index, mode, unit_of(request));
            if (!swallows(mode, request)) upstream.write(request);
        }));
        upstream.on('data', split_stream(response => MODES[mode](response, link)));
        for (const [socket, other] of [[plc, upstream], [upstream, plc]]) {
            socket.on('error', error => console.log(`${port} ${mode}: ${error.message}`));
            socket.on('close', () => other.destroy());
        }
        plc.on('close', () => console.log(`${port} ${mode}: disconnected`));
    });
    server.on('error', error => {
        console.error(`${port} ${mode}: ${error.message}`);
        Deno.exit(1);
    });
    server.listen(port, '0.0.0.0', () => console.log(`${port} ${mode}: listening`));
}

await modbus.start();
CONNECTIONS.forEach(listen);

let last_report = '';
setInterval(() => {
    const lines = counts.map((units, index) => {
        const list = [...units].sort((a, b) => a[0] - b[0]).map(([unit, n]) => `unit ${unit}: ${n}`);
        return `  ${base_port + index} ${CONNECTIONS[index].mode}: ${list.join(', ') || 'none'}`;
    });
    const report = `requests since the start of the server\n${lines.join('\n')}\n`
        + `  of paused polls: ${unexpected} ${unexpected ? 'FAILED' : '(must stay 0)'}`;
    if (report !== last_report) console.log(report);
    last_report = report;
}, REPORT_TIME);
