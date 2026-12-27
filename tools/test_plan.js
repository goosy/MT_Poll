// The plan of the PLC test, shared by the PC side (fault_server.js) and the PLC
// side (gen_tester.js): the connections, their polls and the register values.

export const BASE_PORT = 502;   // port of the first connection, the others follow
export const INTERVAL = 300;    // interval_time of every MT_Poll instance (ms)

// Units with a special meaning. Every other unit is answered normally.
export const PAUSED_UNIT = 9;      // only paused polls use it, so it must get no request
export const EXCEPTION_UNIT = 11;  // answered with a Modbus exception (port of faults)
export const SILENT_UNIT = 12;     // never answered (port of faults)
export const DELAYED_UNIT = 13;    // answered later than one interval (port of faults)

// Register k of a read at address a of unit u, answered as request number seq:
//   k = 0: seq
//   k > 0: (seq + u * UNIT_WEIGHT + (a + k) * ADDRESS_WEIGHT) MOD 65536
// So the PLC can check every byte of a response, and that it is not an old one.
export const UNIT_WEIGHT = 1000;
export const ADDRESS_WEIGHT = 7;

// Registers from here on are a memory: they return what was written.
export const MEMORY_START = 2000;

// How the PLC judges a poll. The numbers are used in the generated SCL.
export const KINDS = {
    READ: 1,          // every response has the expected registers
    WRITE: 2,         // triggered again and again with a new value, the response echoes it
    READBACK: 3,      // reads the register of the WRITE poll just before it in the list
    PAUSED: 4,        // no request, paused flag set
    EXCEPTION: 5,     // data invalid, but no timeout
    SILENT: 6,        // timeout
    SILENT_WRITE: 7,  // triggered once, the timeout resets custom_trigger
};

const read = (unit, address, quantity, more) =>
    ({ kind: 'READ', unit, func: 3, address, quantity, try_times: 10, ...more });
const paused = more => read(PAUSED_UNIT, 0, 2, { kind: 'PAUSED', ...more });

// The polls of a connection that is checked with good responses. Each connection
// starts the list at another poll, so that the long responses of the connections
// do not all arrive in the same PLC cycle.
function polls(connection, long_quantity) {
    const address = MEMORY_START + connection;
    const groups = [
        [read(1, 0, 20)],
        [read(2, 100, long_quantity, { func: 4 })],
        [read(3, 1000, 2)],
        [
            { kind: 'WRITE', unit: 1, func: 6, address, quantity: 0, try_times: 10 },
            read(1, address, 1, { kind: 'READBACK' }),
        ],
        [paused()],
    ];
    const first = connection % groups.length;
    return [...groups.slice(first), ...groups.slice(0, first)].flat();
}

// Connection i uses port BASE_PORT + i. mode is the fault mode of fault_server.js,
// name the instance DB of MT_Poll. 125 registers is the longest Modbus response.
export const CONNECTIONS = [
    { mode: 'normal', name: 'MT_Test_Normal', polls: polls(0, 60) },
    { mode: 'duplicate', name: 'MT_Test_Duplicate', polls: polls(1, 125) },
    { mode: 'split', name: 'MT_Test_Split', polls: polls(2, 125) },
    { mode: 'foreign', name: 'MT_Test_Foreign', polls: polls(3, 60) },
    { mode: 'garbage', name: 'MT_Test_Garbage', polls: polls(4, 60) },
    {
        mode: 'faults', name: 'MT_Test_Faults', polls: [
            // send_start * 8 of this request exceeds the INT range
            read(1, 0, 20, { far: true }),
            // an exception does not clear wait_count: try_times keeps it from timing out
            read(EXCEPTION_UNIT, 0, 2, { kind: 'EXCEPTION', try_times: 32000 }),
            read(SILENT_UNIT, 0, 2, { kind: 'SILENT', try_times: 2 }),
            read(DELAYED_UNIT, 0, 20, { try_times: 2 }),
            { kind: 'SILENT_WRITE', unit: SILENT_UNIT, func: 6, address: 0, quantity: 1, try_times: 2 },
            paused(),
        ],
    },
    { mode: 'paused', name: 'MT_Test_Paused', polls: [paused(), paused({ enable: false })] },
];
