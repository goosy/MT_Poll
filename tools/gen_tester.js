// Generate the PLC side of the MT_Poll test from test_plan.js.
//
// Usage: deno task gen
// Writes into s7pro/, for Step 7 and PCS7:
//   MT_Test(step7|pcs7).scl  the test
//   MT_Poll(step7|pcs7).scl  copies of the block under test
//   symbols.asc              the symbol table, common to both
// The .scl files are written as Step 7 and PCS7 import them: GBK, CRLF. Nothing
// else in s7pro/ is touched.

import iconv from 'npm:iconv-lite@0.6';
import { ADDRESS_WEIGHT, BASE_PORT, CONNECTIONS, INTERVAL, KINDS, UNIT_WEIGHT } from './test_plan.js';

const root = new URL('../', import.meta.url);
const OUT_DIR = 's7pro/';
const VARIANTS = { step7: 'Step 7', pcs7: 'PCS7' };

// Block numbers of the symbol table. The instance DBs take one number per
// connection from inst on.
const SYMBOLS = { mt_poll: 344, tester: 345, result: 344, config: 345, polls: 346, recv: 347, inst: 348 };

const TEST_TIME = 60000; // default duration of the test (ms)
const HEADER_SIZE = 16;  // bytes of a poll in the poll list
const REQUEST_SIZE = 12; // bytes of a request
const FAR_START = 5000;  // start of the far request: its bit address does not fit in an INT
const CANARY = 'W#16#A5A5'; // MBAP header of a paused poll, MT_Poll must leave it alone

const hex = (value, digits) => value.toString(16).toUpperCase().padStart(digits, '0');
const byte = value => `B#16#${hex(value, 2)}`;
const word = value => `W#16#${hex(value, 4)}`;
const bool = value => value ? 'TRUE' : 'FALSE';

// ---- all polls, numbered over all connections ----

const polls = CONNECTIONS.flatMap(({ polls: list }, connection) =>
    list.map((poll, index) => ({ ...poll, connection, index })));
// the far request follows the others, its own entry in request[] is not used
const near_size = polls.length * (HEADER_SIZE + REQUEST_SIZE);
let recv_size = 0;
for (const [no, poll] of polls.entries()) {
    poll.send_start = poll.far ? FAR_START : polls.length * HEADER_SIZE + no * REQUEST_SIZE;
    poll.request = poll.far ? 'far_request' : `request[${no}]`;
    poll.recv_start = recv_size;
    // header and byte count, then the registers; the echo of a write takes 7 bytes
    recv_size += poll.func === 6 ? 8 : 4 + 2 * poll.quantity;
}
// a poll must reach half of the responses it gets when all polls take turns
const MAX_ACTIVE = Math.max(...CONNECTIONS.map(c => c.polls.filter(p => p.kind !== 'PAUSED').length));
const TIME_PER_GOOD = 2 * INTERVAL * MAX_ACTIVE;

const poll_table = polls.map((p, no) =>
    `//   ${String(no).padStart(2)}  ${CONNECTIONS[p.connection].name}[${p.index}]`.padEnd(32)
    + `${p.kind}, unit ${p.unit}, func ${p.func}, address ${p.address}`
    + (p.func === 6 ? '' : `, ${p.quantity} registers`)
    + (p.far ? `, request at byte ${FAR_START}` : '')).join('\n');

// the disconnect test uses the first connection
const FLAG_TEST = CONNECTIONS[0];

const request_fields = `    MBAP_seq : WORD;
    MBAP_protocol : WORD;
    MBAP_length : WORD;
    unit_ID : BYTE;
    func_code : BYTE;
    address : WORD;
    data : WORD;`;

// ---- the SCL text ----

const CONFIG = '"MT_Test_Config"';
const RESULT = '"MT_Test_Result"';

const list_decl = CONNECTIONS.map(({ polls: list }, i) => `  list${i} : ARRAY[0..${list.length - 1}] OF STRUCT
    enable : BOOL;
    timeout : BOOL;
    continuous : BOOL;
    periodicity : BOOL;
    is_modbus : BOOL;
    custom_trigger : BOOL;
    request : BOOL;
    request_fo : BOOL;
    try_times : INT;
    send_DB : INT;
    send_start : INT;
    recv_DB : INT;
    recv_start : INT;
    status : WORD;
    wait_count : INT;
  END_STRUCT;`).join('\n');

const is_periodic = p => !['WRITE', 'SILENT_WRITE', 'PAUSED'].includes(p.kind) || p.enable === false;
// The DB numbers are initial values too: after a download of MT_Test_Polls alone,
// MT_Poll must not access DB 0.
const poll_values = polls.map((p, no) => {
    const list = `list${p.connection}[${p.index}]`;
    const { request } = p;
    return `  ${list}.enable := ${bool(p.enable !== false)}; ${list}.periodicity := ${bool(is_periodic(p))};
  ${list}.send_DB := ${SYMBOLS.polls}; ${list}.recv_DB := ${SYMBOLS.recv};
  ${list}.try_times := ${p.try_times}; ${list}.send_start := ${p.send_start}; ${list}.recv_start := ${p.recv_start};
  ${request}.MBAP_length := W#16#0006; ${request}.unit_ID := ${byte(p.unit)}; ${request}.func_code := ${byte(p.func)};
  ${request}.address := ${word(p.address)}; ${request}.data := ${word(p.quantity)};`;
}).join('\n');

const configure = CONNECTIONS.map(({ name }, i) => `  "${name}".TCON_Parameters.id := INT_TO_WORD(${CONFIG}.first_id + ${i});
  "${name}".TCON_Parameters.local_device_id := ${CONFIG}.local_device_id;
  "${name}".TCON_Parameters.rem_tsap_id_len := B#16#2;
  "${name}".TCON_Parameters.rem_staddr[1] := ip1;
  "${name}".TCON_Parameters.rem_staddr[2] := ip2;
  "${name}".TCON_Parameters.rem_staddr[3] := ip3;
  "${name}".TCON_Parameters.rem_staddr[4] := ip4;
  w := INT_TO_WORD(${CONFIG}.first_port + ${i});
  "${name}".TCON_Parameters.rem_tsap_id[1] := WORD_TO_BYTE(SHR(IN := w, N := 8));
  "${name}".TCON_Parameters.rem_tsap_id[2] := WORD_TO_BYTE(w);
  "${name}".reset := TRUE;`).join('\n');

const calls = CONNECTIONS.map(({ name }, i) =>
    `"MT_Poll"."${name}"(interval_time := ${INTERVAL}, data := "MT_Test_Polls".list${i});`).join('\n');

const symbols = [
    ['MT_Poll', 'FB', SYMBOLS.mt_poll, 'FB', SYMBOLS.mt_poll, 'modbusTCP OUC main process'],
    ['MT_Tester', 'FC', SYMBOLS.tester, 'FC', SYMBOLS.tester, 'MT_Poll test'],
    ['MT_Test_Result', 'DB', SYMBOLS.result, 'DB', SYMBOLS.result, 'MT_Poll test result'],
    ['MT_Test_Config', 'DB', SYMBOLS.config, 'DB', SYMBOLS.config, 'MT_Poll test configuration'],
    ['MT_Test_Polls', 'DB', SYMBOLS.polls, 'DB', SYMBOLS.polls, 'MT_Poll test poll lists and requests'],
    ['MT_Test_Recv', 'DB', SYMBOLS.recv, 'DB', SYMBOLS.recv, 'MT_Poll test receive areas'],
    ...CONNECTIONS.map(({ name, mode }, i) =>
        [name, 'DB', SYMBOLS.inst + i, 'FB', SYMBOLS.mt_poll, `MT_Poll test instance, mode ${mode}`]),
];

const source = platform => `// Test of MT_Poll for ${VARIANTS[platform]}, S7-300/400.
// Generated by tools/gen_tester.js from tools/test_plan.js.
// Do not edit, generate it again.
//
// Before compiling, import symbols.asc, compile MT_Poll(${platform}).scl and copy
// SFC 64 TIME_TCK from the Standard Library into the block folder:
${symbols.map(([name, type, no]) => `//   ${name.padEnd(20)}${type} ${no}`).join('\n')}
// If another number is used for MT_Test_Polls or MT_Test_Recv, change POLLS_DB or
// RECV_DB in MT_Tester as well.
//
// Set the IP address of the PC and local_device_id in MT_Test_Config, start the
// server on the PC (deno task server) and call "MT_Tester" in OB1. The test runs
// once, then sets "MT_Test_Result".done. It passed when all_passed is TRUE and the
// server reports no request of a paused poll. Set "MT_Test_Result".restart to TRUE
// to apply a changed configuration and to run the test again.
//
// Numbers of the polls in MT_Test_Result:
${poll_table}

${CONNECTIONS.map(({ name }) => `DATA_BLOCK "${name}" "MT_Poll"\nBEGIN\nEND_DATA_BLOCK`).join('\n\n')}

DATA_BLOCK "MT_Test_Config"
TITLE = 'MT_Poll test configuration'
AUTHOR : Goosy
FAMILY : GooLib
STRUCT
  server_ip : ARRAY[1..4] OF INT;         // IP address of the PC, e.g. 192, 168, 0, 1
  first_port : INT := ${BASE_PORT};               // port of the first connection, the others follow
  first_id : INT := 241;                  // connection ID of the first connection, the others follow
  local_device_id : BYTE := B#16#2;       // depends on the CPU, see the table in README.md
  test_time : DINT := L#${TEST_TIME};          // duration of the test (ms)
END_STRUCT
BEGIN
  server_ip[1] := 192;
  server_ip[2] := 168;
  server_ip[3] := 0;
  server_ip[4] := 1;
END_DATA_BLOCK

DATA_BLOCK "MT_Test_Result"
TITLE = 'MT_Poll test result'
AUTHOR : Goosy
FAMILY : GooLib
STRUCT
  restart : BOOL := TRUE;       // set to TRUE to run the test again
  in_progress : BOOL;           // the test is running
  done : BOOL;                  // the test has ended
  all_passed : BOOL;            // done, no corrupt response, no failed poll and flag_check 2
  start_time : DINT;            // TIME_TCK when the test began (ms)
  elapsed : DINT;               // progress: time since the test began (ms)
  good_count : DINT;            // progress: good responses of all polls
  corrupt_count : DINT;         // responses with a wrong content
  flag_check : INT;             // disconnect test: 0 not run, 1 disconnecting, 2 passed, 3 failed
  flag_poll : INT;              // poll whose received flag it checks
  fail_count : INT;             // polls that failed at the end
  first_poll : INT := -1;       // poll of the first corrupt response, -1 for none
  first_byte : INT;             // wrong byte in its receive area, 0 for an unexpected response
  first_expect : WORD;          // expected and actual value there
  first_actual : WORD;
  outcome : ARRAY[0..${polls.length - 1}] OF INT;  // per poll: 0 not judged, 1 passed, 2 failed
  good : ARRAY[0..${polls.length - 1}] OF INT;     // per poll: good responses
  kind : ARRAY[0..${polls.length - 1}] OF INT;     // per poll: how it is judged, see KIND_ in MT_Tester
  last_seq : ARRAY[0..${polls.length - 1}] OF DINT; // READ: sequence number of the last response
  phase : ARRAY[0..${polls.length - 1}] OF INT;    // WRITE: 0 idle, 1 written, 2 echoed, to be read back
END_STRUCT
BEGIN
${polls.map((p, no) => `  kind[${no}] := ${KINDS[p.kind]};`).join('\n')}
END_DATA_BLOCK

DATA_BLOCK "MT_Test_Polls"
TITLE = 'MT_Poll test polls'
AUTHOR : Goosy
FAMILY : GooLib
STRUCT
  // The lists follow each other, so poll n of the test is at byte n * ${HEADER_SIZE}.
${list_decl}
  request : ARRAY[0..${polls.length - 1}] OF STRUCT
${request_fields}
  END_STRUCT;
  pad : ARRAY[0..${FAR_START - near_size - 1}] OF BYTE; // puts far_request at byte ${FAR_START}
  far_request : STRUCT
${request_fields}
  END_STRUCT;
END_STRUCT
BEGIN
${poll_values}
END_DATA_BLOCK

DATA_BLOCK "MT_Test_Recv"
TITLE = 'MT_Poll test receive'
AUTHOR : Goosy
FAMILY : GooLib
STRUCT
  data : ARRAY[0..${recv_size - 1}] OF BYTE;
END_STRUCT
BEGIN
END_DATA_BLOCK

FUNCTION "MT_Tester" : VOID
TITLE = 'MT_Poll test'
AUTHOR : Goosy
FAMILY : GooLib
VERSION : '1.0'

CONST
  POLLS_DB := ${word(SYMBOLS.polls)};       // number of MT_Test_Polls (DB ${SYMBOLS.polls})
  RECV_DB := ${word(SYMBOLS.recv)};        // number of MT_Test_Recv (DB ${SYMBOLS.recv})
  LAST_POLL := ${polls.length - 1};
  TIME_PER_GOOD := ${TIME_PER_GOOD};        // a poll needs one good response in this time (ms)
${Object.entries(KINDS).map(([name, no]) => `  KIND_${name} := ${no};`).join('\n')}
END_CONST

VAR_TEMP
  w_polls : WORD;
  w_recv : WORD;
  n : INT;                      // number of the poll
  p : INT;                      // its start in MT_Test_Polls
  q : INT;                      // its request in MT_Test_Polls
  r : INT;                      // its receive area in MT_Test_Recv
  k : INT;                      // register
  last_k : INT;
  kind : INT;
  wrong : INT;                  // first wrong byte of the receive area, -1 for none
  expect : WORD;
  actual : WORD;
  w : WORD;
  seq : DINT;
  step : DINT;                  // seq since the last response
  value : DINT;                 // expected register
  counts : BOOL;                // the response counts as a good one
  passed : BOOL;
  working : BOOL;
  invalid : BOOL;
  timeout : BOOL;
  ip1 : BYTE;
  ip2 : BYTE;
  ip3 : BYTE;
  ip4 : BYTE;
END_VAR

BEGIN
w_polls := POLLS_DB;
w_recv := RECV_DB;

IF ${RESULT}.restart THEN
  ${RESULT}.restart := FALSE;
  ${RESULT}.in_progress := TRUE;
  ${RESULT}.done := FALSE;
  ${RESULT}.all_passed := FALSE;
  ${RESULT}.corrupt_count := 0;
  ${RESULT}.fail_count := 0;
  ${RESULT}.first_poll := -1;
  ${RESULT}.first_byte := 0;
  ${RESULT}.first_expect := W#16#0;
  ${RESULT}.first_actual := W#16#0;
  ${RESULT}.flag_check := 0;
  ${RESULT}.elapsed := 0;
  ${RESULT}.good_count := 0;
  FOR n := 0 TO LAST_POLL BY 1 DO
    p := n * ${HEADER_SIZE};
    ${RESULT}.outcome[n] := 0;
    ${RESULT}.good[n] := 0;
    ${RESULT}.last_seq[n] := -1;
    ${RESULT}.phase[n] := 0;
    WORD_TO_BLOCK_DB(w_polls).DW[p + 4] := w_polls;
    WORD_TO_BLOCK_DB(w_polls).DW[p + 8] := w_recv;
    // a silent write is triggered here only, the timeout must reset it
    WORD_TO_BLOCK_DB(w_polls).DX[p, 5] := ${RESULT}.kind[n] = KIND_SILENT_WRITE;
    r := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[p + 10]);
    WORD_TO_BLOCK_DB(w_recv).DW[r] := W#16#0;
    IF ${RESULT}.kind[n] = KIND_PAUSED THEN
      q := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[p + 6]);
      WORD_TO_BLOCK_DB(w_polls).DW[q] := ${CANARY};
      WORD_TO_BLOCK_DB(w_polls).DW[q + 2] := ${CANARY};
    END_IF;
  END_FOR;

  // connection parameters, applied by the reset of MT_Poll
  ip1 := WORD_TO_BYTE(INT_TO_WORD(${CONFIG}.server_ip[1]));
  ip2 := WORD_TO_BYTE(INT_TO_WORD(${CONFIG}.server_ip[2]));
  ip3 := WORD_TO_BYTE(INT_TO_WORD(${CONFIG}.server_ip[3]));
  ip4 := WORD_TO_BYTE(INT_TO_WORD(${CONFIG}.server_ip[4]));
${configure}
  ${RESULT}.start_time := TIME_TO_DINT(SFC64());
END_IF;

// The blocks are called after the test as well, as an application does.
${calls}

IF NOT ${RESULT}.in_progress THEN
  RETURN;
END_IF;

// The connection was closed in the cycle after a response: the received flag
// of that response must be gone.
IF ${RESULT}.flag_check = 1 THEN
  p := ${RESULT}.flag_poll * ${HEADER_SIZE};
  r := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[p + 10]);
  IF WORD_TO_BLOCK_DB(w_recv).DX[r, 2] THEN
    ${RESULT}.flag_check := 3;
  ELSE
    ${RESULT}.flag_check := 2;
  END_IF;
END_IF;

// Check the responses of this cycle. Downwards: a READBACK is checked before the
// echo of its WRITE. If both arrive in one cycle, it was read before the write.
FOR n := LAST_POLL TO 0 BY -1 DO
  p := n * ${HEADER_SIZE};
  q := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[p + 6]);
  r := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[p + 10]);
  kind := ${RESULT}.kind[n];

  IF WORD_TO_BLOCK_DB(w_recv).DX[r, 2] THEN
    // once per test: close the connection in the next call of this instance
    IF ${RESULT}.flag_check = 0 AND n <= ${FLAG_TEST.polls.length - 1} THEN
      ${RESULT}.flag_check := 1;
      ${RESULT}.flag_poll := n;
      "${FLAG_TEST.name}".discon_trigger := TRUE;
    END_IF;

    wrong := -1;
    counts := TRUE;
    expect := W#16#0;
    actual := W#16#0;

    IF kind = KIND_READ OR kind = KIND_READBACK THEN
      // number of data bytes
      last_k := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[q + 10]) - 1;
      expect := INT_TO_WORD((last_k + 1) * 2);
      actual := BYTE_TO_WORD(WORD_TO_BLOCK_DB(w_recv).DB[r + 3]);
      IF actual <> expect THEN
        wrong := 3;
      END_IF;
    END_IF;

    IF wrong < 0 AND kind = KIND_READ THEN
      // register 0 is the sequence number, it must not go back
      seq := WORD_TO_INT(WORD_TO_BLOCK_DB(w_recv).DW[r + 4]);
      IF seq < 0 THEN
        seq := seq + 65536;
      END_IF;
      IF ${RESULT}.last_seq[n] >= 0 THEN
        step := seq - ${RESULT}.last_seq[n];
        IF step < 0 THEN // it wraps after 65535
          step := step + 65536;
        END_IF;
        IF step >= 32768 THEN
          wrong := 4;
          expect := DWORD_TO_WORD(DINT_TO_DWORD(${RESULT}.last_seq[n]));
          actual := WORD_TO_BLOCK_DB(w_recv).DW[r + 4];
        END_IF;
      END_IF;
      ${RESULT}.last_seq[n] := seq;
      // the other registers follow from it, the unit and the address
      value := seq + WORD_TO_INT(BYTE_TO_WORD(WORD_TO_BLOCK_DB(w_polls).DB[q + 6])) * DINT#${UNIT_WEIGHT}
        + WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[q + 8]) * DINT#${ADDRESS_WEIGHT};
      value := value MOD 65536;
      FOR k := 1 TO last_k BY 1 DO
        value := value + ${ADDRESS_WEIGHT};
        IF value >= 65536 THEN
          value := value - 65536;
        END_IF;
        w := DWORD_TO_WORD(DINT_TO_DWORD(value));
        IF wrong < 0 AND WORD_TO_BLOCK_DB(w_recv).DW[r + 4 + k * 2] <> w THEN
          wrong := 4 + k * 2;
          expect := w;
          actual := WORD_TO_BLOCK_DB(w_recv).DW[r + 4 + k * 2];
        END_IF;
      END_FOR;
    ELSIF wrong < 0 AND kind = KIND_READBACK THEN
      // the value is known only after the echo of the write
      counts := ${RESULT}.phase[n - 1] = 2;
      IF counts THEN
        expect := WORD_TO_BLOCK_DB(w_polls).DW[q - ${REQUEST_SIZE} + 10];
        actual := WORD_TO_BLOCK_DB(w_recv).DW[r + 4];
        IF actual <> expect THEN
          wrong := 4;
        END_IF;
        ${RESULT}.phase[n - 1] := 0;
      END_IF;
    ELSIF kind = KIND_WRITE THEN
      // the echo of the address and of the value; the trigger must be reset
      expect := WORD_TO_BLOCK_DB(w_polls).DW[q + 8];
      actual := WORD_TO_BLOCK_DB(w_recv).DW[r + 3];
      IF actual <> expect THEN
        wrong := 3;
      ELSE
        expect := WORD_TO_BLOCK_DB(w_polls).DW[q + 10];
        actual := WORD_TO_BLOCK_DB(w_recv).DW[r + 5];
        IF actual <> expect OR WORD_TO_BLOCK_DB(w_polls).DX[p, 5] THEN
          wrong := 5;
        END_IF;
      END_IF;
      counts := ${RESULT}.phase[n] = 1;
      IF counts THEN
        ${RESULT}.phase[n] := 2;
      END_IF;
    ELSIF wrong < 0 AND kind <> KIND_READ THEN
      wrong := 0; // a poll of this kind must not get a valid response
    END_IF;

    // unit_ID and func_code
    IF wrong <> 0
      AND WORD_TO_BLOCK_DB(w_recv).DW[r + 1] <> WORD_TO_BLOCK_DB(w_polls).DW[q + 6]
    THEN
      wrong := 1;
      expect := WORD_TO_BLOCK_DB(w_polls).DW[q + 6];
      actual := WORD_TO_BLOCK_DB(w_recv).DW[r + 1];
    END_IF;

    IF wrong >= 0 THEN
      IF ${RESULT}.corrupt_count = 0 THEN
        ${RESULT}.first_poll := n;
        ${RESULT}.first_byte := wrong;
        ${RESULT}.first_expect := expect;
        ${RESULT}.first_actual := actual;
      END_IF;
      ${RESULT}.corrupt_count := ${RESULT}.corrupt_count + 1;
    ELSIF counts AND ${RESULT}.good[n] < 32767 THEN
      ${RESULT}.good_count := ${RESULT}.good_count + 1;
      ${RESULT}.good[n] := ${RESULT}.good[n] + 1;
    END_IF;
  END_IF;

  // the next write, once the last one has been read back
  IF kind = KIND_WRITE AND ${RESULT}.phase[n] = 0 THEN
    k := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[q + 10]) MOD 30000 + 1;
    WORD_TO_BLOCK_DB(w_polls).DW[q + 10] := INT_TO_WORD(k);
    WORD_TO_BLOCK_DB(w_polls).DX[p, 5] := TRUE;
    ${RESULT}.phase[n] := 1;
  END_IF;
END_FOR;

${RESULT}.elapsed := TIME_TO_DINT(SFC64()) - ${RESULT}.start_time;
IF ${RESULT}.elapsed < 0 THEN // TIME_TCK wrapped
  ${RESULT}.elapsed := ${RESULT}.elapsed + 2147483647;
END_IF;
IF ${RESULT}.elapsed < ${CONFIG}.test_time THEN
  RETURN;
END_IF;

// The time is over: judge every poll.
FOR n := 0 TO LAST_POLL BY 1 DO
  p := n * ${HEADER_SIZE};
  r := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[p + 10]);
  kind := ${RESULT}.kind[n];
  working := WORD_TO_BLOCK_DB(w_recv).DX[r, 0];
  invalid := WORD_TO_BLOCK_DB(w_recv).DX[r, 1];
  timeout := WORD_TO_BLOCK_DB(w_polls).DX[p, 1];
  IF kind = KIND_PAUSED THEN
    q := WORD_TO_INT(WORD_TO_BLOCK_DB(w_polls).DW[p + 6]);
    passed := WORD_TO_BLOCK_DB(w_recv).DX[r, 3] AND NOT working AND NOT invalid AND NOT timeout
      AND WORD_TO_BLOCK_DB(w_polls).DW[q] = ${CANARY}
      AND WORD_TO_BLOCK_DB(w_polls).DW[q + 2] = ${CANARY};
  ELSIF kind = KIND_EXCEPTION THEN
    passed := invalid AND NOT working AND NOT timeout;
  ELSIF kind = KIND_SILENT THEN
    passed := invalid AND NOT working AND timeout;
  ELSIF kind = KIND_SILENT_WRITE THEN
    // paused again after the timeout has reset custom_trigger
    passed := invalid AND NOT working AND NOT WORD_TO_BLOCK_DB(w_polls).DX[p, 5];
  ELSE
    value := ${RESULT}.good[n];
    passed := working AND NOT invalid AND NOT timeout
      AND value >= ${CONFIG}.test_time / TIME_PER_GOOD AND value > 0;
  END_IF;
  IF passed THEN
    ${RESULT}.outcome[n] := 1;
  ELSE
    ${RESULT}.outcome[n] := 2;
    ${RESULT}.fail_count := ${RESULT}.fail_count + 1;
  END_IF;
END_FOR;
${RESULT}.in_progress := FALSE;
${RESULT}.done := TRUE;
${RESULT}.all_passed := ${RESULT}.fail_count = 0 AND ${RESULT}.corrupt_count = 0
  AND ${RESULT}.flag_check = 2;
END_FUNCTION
`;

// ---- output ----

const write_scl = (name, text) =>
    Deno.writeFileSync(new URL(OUT_DIR + name, root), iconv.encode(text.replace(/\r?\n/g, '\r\n'), 'gbk'));

// fixed-width symbol table of Step 7:
// 126,<name 23> <block 4><number 5><bit 2> <type 4><number 5> <comment 80>, CRLF
const symbol_line = ([name, block, no, type, type_no, comment]) =>
    `126,${name.padEnd(23)} ${block.padEnd(4)}${String(no).padStart(5)}   `
    + `${type.padEnd(4)}${String(type_no).padStart(5)} ${comment.padEnd(80)}\r\n`;

Deno.mkdirSync(new URL(OUT_DIR, root), { recursive: true });
for (const platform of Object.keys(VARIANTS)) {
    write_scl(`MT_Test(${platform}).scl`, source(platform));
    const name = `MT_Poll(${platform}).scl`;
    write_scl(name, Deno.readTextFileSync(new URL(name, root)));
}
Deno.writeTextFileSync(new URL(`${OUT_DIR}symbols.asc`, root), symbols.map(symbol_line).join(''));
console.log(`${OUT_DIR}: ${CONNECTIONS.length} connections, ${polls.length} polls, ${symbols.length} symbols`);
