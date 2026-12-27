# PLC test of MT_Poll

English | [简体中文](README.zh-cn.md)

A TCP proxy runs on the PC, and a test FC in the PLC connects to it with 7 instances of MT_Poll. The proxy damages the responses according to the port, and the PLC checks every byte it receives. The test is only meant for use before a release; applications do not need it.

## Files

| File | Description |
|---|---|
| `tools/test_plan.js` | The test plan: connections, polls and register values, shared by the PC and the PLC side |
| `tools/fault_server.js` | PC side: the TCP proxy; es-modbus behind it only gives normal responses |
| `tools/gen_tester.js` | Generates the PLC side into `s7pro/` (not in git) |

`deno task gen` writes:

| File | Description |
|---|---|
| `s7pro/MT_Test(step7\|pcs7).scl` | The test |
| `s7pro/MT_Poll(step7\|pcs7).scl` | Copies of the MT_Poll sources currently checked out |
| `s7pro/symbols.asc` | Symbol table for both step7 and pcs7 |

The `.scl` files are GBK with CRLF line endings.

## Preparation

- PC: install [Deno](https://deno.com/), e.g. `winget install DenoLand.Deno`. Run all commands in the root of the repository; the first run downloads `es-modbus` and `iconv-lite` from npm and needs internet access.
- PLC: an S7-300/400 with an integrated PN interface, reachable from the PC, with at least 7 free TCP connections. It must be a real PLC, PLCSIM does not support open user communication.
- STEP 7 project: configure the hardware, provide FB63 to FB66, SFB4 and their symbols as described in [Dependencies of the main README](../README.md#dependencies), and copy SFC64 (TIME_TCK) from System Function Blocks of the Standard Library.

## Steps

1. Check out the MT_Poll version to test and run `deno task gen`. It overwrites the files above, including parameters changed in them by hand.
1. Run `deno task server` on the PC and allow TCP ports 502 to 508 in the firewall. `deno task server <port>` changes the first port; the proxy also uses the port before it (501) locally.
1. Import `symbols.asc`, then compile `MT_Poll(*).scl` and `MT_Test(*).scl`. If a block number is taken, change the symbol table; for `MT_Test_Polls` or `MT_Test_Recv` also change the constant `POLLS_DB` or `RECV_DB` in `MT_Tester`.
1. Call `MT_Tester` in OB1 and download.
1. Change the parameters in `MT_Test_Config` online, then set `MT_Test_Result.restart` to TRUE. Or change the initial values in `MT_Test(*).scl` before compiling: the test then starts by itself after the download.
1. Read the result after about 60 seconds.

Several long responses may arrive in one cycle, which makes that cycle noticeably longer on a slow CPU: mind the cycle monitoring time of OB1.

### MT_Test_Config

| Member | Default | Description |
|---|---|---|
| `server_ip[1..4]` | 192, 168, 0, 1 | IP address of the PC |
| `first_port` | 502 | First port, the other connections follow |
| `first_id` | 241 | First connection ID, the other connections follow |
| `local_device_id` | `B#16#2` | Device ID of the local interface, depends on the CPU: see the table in the [main README](../README.md#inputs) |
| `test_time` | 60000 | Duration of the test (ms) |

## Ports

| Port | Mode | What the proxy does |
|---|---|---|
| 502 | normal | Forwards the response |
| 503 | duplicate | Sends every response twice in one write |
| 504 | split | Splits every response into 2 or 3 pieces, 10 to 100 ms apart |
| 505 | foreign | Sends a frame whose transaction ID belongs to no poll before every response, at random glued to it or apart |
| 506 | garbage | Inserts garbage bytes before every 7th response; a few responses are lost, but no poll may time out |
| 507 | faults | Unit 11 gives an exception response, unit 12 no response, unit 13 a response after 450 ms (`interval_time` is 300 ms), the others are normal |
| 508 | paused | All polls are paused, no request may arrive |

Ports 502 to 506 each have 3 read polls, a write poll triggered manually, a poll that reads the written value back, and a paused poll.

Besides the faults of the proxy, the test checks:

- the request of one read on port 507 is at byte 5000 of its send block;
- once per test, the connection of port 502 is closed by `discon_trigger` right after a response, so the server reports a reconnection there.

### Report of the server

Every 10 seconds the server prints how many requests it has received, unless there are no new ones. The numbers are per port and unit, counted since the start of the server. For example:

```
requests since the start of the server
  502 normal: unit 1: 104, unit 2: 36, unit 3: 34
  ...
  508 paused: none
  of paused polls: 0 (must stay 0)
```

- These are the requests sent by the PLC, not the result of the test. The PLC goes on polling after the test, so the numbers keep growing.
- 502 to 506: unit 1 has 3 polls (read, write, read back), so it gets about 3 times as many requests as unit 2 or 3. Only twice as many means that no write was sent: the test is not running, or the write timed out before the server was started. Set `restart` to TRUE to run the test again.
- 507: the write to unit 12 is triggered once and stops after its timeout, so unit 12 gets only a few requests more than the others.
- `of paused polls`: requests sent by paused polls, must always be 0.

## Result

The test passed if both hold:

- `MT_Test_Result.all_passed` is TRUE;
- `of paused polls` is 0 in the report of the server. Only the PC side can see whether a paused poll sent a request.

Members of `MT_Test_Result`:

- `restart`: set to TRUE to run the test again and to apply changes of `MT_Test_Config`.
- `in_progress`, `done`, `all_passed`.
- `elapsed`, `good_count`: the progress, i.e. the time run so far in ms and the good responses of all polls; they increase all through the test. So does `good[n]` of each poll; without errors, the other fields only change at the end.
- `flag_check`: the received flag when the connection is closed right after a response: 0 not run, 1 disconnecting, 2 passed, 3 the flag was still set. `flag_poll` is the poll checked.
- `corrupt_count`: responses with a wrong content. `first_poll`, `first_byte`, `first_expect` and `first_actual` give the poll of the first one, the byte in its receive area, and the expected and actual value; `first_byte` 0 means a response that must not come.
- `fail_count`, `outcome[n]`: number of failed polls, and the outcome of each poll (1 passed, 2 failed).
- `good[n]`: good responses of each poll.

The header of the generated `MT_Test(*).scl` lists the poll numbers `n`. How each kind of poll is judged:

| Kind | Criteria |
|---|---|
| Read | Unit, function code, byte count and every register are right, and the sequence number does not go back; enough good responses; at the end working, valid and no timeout |
| Write and read back | The response echoes address and value, `custom_trigger` is reset, and another poll reads the same value back; enough good responses |
| Exception response | Data invalid, no timeout (`try_times` is very large) |
| No response | Data invalid, timeout; the timeout resets `custom_trigger` of a manually triggered write |
| Paused | Paused flag TRUE, no response received, the MBAP header of its request still holds `W#16#A5A5` |

Also check the diagnostic buffer of the CPU by hand: the test must not cause area length errors (16#2522, 16#2523).
