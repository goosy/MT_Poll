# S7 ModbusTCP polling block

English | [简体中文](README.zh-cn.md)

Makes the PLC a ModbusTCP master (client) that polls one remote `IP:port` through the PN interface of the CPU, working through a list of polls in turn. Each connection uses one instance data block and can have several polls; the block establishes the connection and reconnects by itself.

## Files

| File | Description |
|---|---|
| `MT_Poll(step7).scl` | Step 7 (S7-300/400) |
| `MT_Poll(pcs7).scl` | PCS7: same parameters and program logic as the Step 7 version, with attributes added (`S7_shortcut`, `S7_dynamic`, ...) |
| `MT.yaml` | example configuration of connections and polls for the SCL code generator [S7_SCL_Gen](https://github.com/goosy/S7_SCL_Gen); not needed to use the block directly |
| `tools/`, `deno.json` | PLC test for use before a release, see [tools/README.md](tools/README.md); not needed to use the block |

## Dependencies

The CPU must be an S7-300/400 with an integrated PN interface that supports open user communication. Each instance of MT_Poll uses one TCP connection; the technical data of the CPU give the number available.

The project needs these blocks, copied from the Standard Library of STEP 7:

| Symbol | Block | Place in the library |
|---|---|---|
| `TSEND` | FB63 | Communication Blocks |
| `TRCV` | FB64 | Communication Blocks |
| `TCON` | FB65 | Communication Blocks |
| `TDISCON` | FB66 | Communication Blocks |
| `TON` | SFB4 | System Function Blocks |

The sources refer to these blocks by symbol: before compiling, the symbol table must contain the symbols above and a free FB number for `MT_Poll`, e.g. FB344.

## Parameters

### Inputs

| Parameter | Type | Default | Description |
|---|---|---|---|
| `TCON_Parameters` | STRUCT | see below | TCON connection parameters, normally set in the instance data block |
| `interval_time` | DINT | `200` | interval of a single inquiry in ms |
| `data` | ANY | | poll list data area, see "Poll list" |

`data` must be given in every call and cannot be omitted: the block overwrites this pointer in the instance data block when it sends.

These members of `TCON_Parameters` are set for each connection; the others keep their defaults:

| Member | Default | Description |
|---|---|---|
| `id` | `W#16#1` | connection ID, must be different for each connection in a CPU |
| `local_device_id` | `B#16#2` | device ID of the local communication interface, depends on the CPU model, rack and interface, see the table below |
| `rem_staddr[1..4]` | `192.168.0.1` | remote IP address, one part per byte |
| `rem_tsap_id[1..2]` | `B#16#1, B#16#F6` | remote port, high byte first, 502 by default |
| `rem_tsap_id_len` | `B#16#0` | must be set to `B#16#2` |

`local_device_id` of each CPU, for its integrated PN interface:

| CPU | Interface | `local_device_id` |
|---|---|---|
| IM151-8 PN/DP | | `B#16#1` |
| CPU 31x-2 PN/DP, CPU 314C-2 PN/DP, IM154-8 PN/DP | | `B#16#2` |
| CPU 317-2 PN/DP | X2 | `B#16#2` |
| CPU 317-2 PN/DP | X4 | `B#16#4` |
| CPU 315T-3 PN/DP, CPU 317T-3 PN/DP, CPU 317TF-3 PN/DP | | `B#16#3` |
| CPU 319-3 PN/DP | X3 | `B#16#3` |
| CPU 319-3 PN/DP | X4 | `B#16#4` |
| CPU 412-2 PN, CPU 414-3 PN/DP, CPU 416-3 PN/DP | | `B#16#5` |
| CPU 412-5H, 414-5H, 416-5H, 417-5H PN/DP | X5 | rack 0: `B#16#5`, rack 1: `B#16#15` |
| CPU 410-5H | X5 | rack 0: `B#16#5`, rack 1: `B#16#15` |
| CPU 410-5H | X8 | rack 0: `B#16#8`, rack 1: `B#16#18` |

The hardware configuration shows the interface and rack numbers.

### In/outs

| Parameter | Type | Default | Description |
|---|---|---|---|
| `reset` | BOOL | `TRUE` | reinitialize: read the poll list again and rebuild the connection; reset automatically when done |
| `discon_trigger` | BOOL | `FALSE` | close the TCP connection; reset automatically, after which the block reconnects |
| `con_trigger` | BOOL | `FALSE` | connect trigger, controlled by the block |
| `send_trigger` | BOOL | `FALSE` | send trigger, controlled by the block |
| `recv_trigger` | BOOL | `TRUE` | receive trigger, controlled by the block |
| `on_poll` | BOOL | `FALSE` | a single inquiry is in progress, controlled by the block |

Set `reset` after changing the location or length of the poll list, or the connection parameters.

## Data structures

### Poll list

`data` points to a contiguous list of poll definitions in a data block, 16 bytes per poll. The pointer must be of type BYTE with a length of 16 × number of polls; in SCL, just pass the array of structures.

| Offset | Member | Type | Description |
|---|---|---|---|
| +0.0 | `enable` | BOOL | enable this poll |
| +0.1 | `timeout` | BOOL | communication timeout, written by the block |
| +0.2 | `continuous` | BOOL | reserved |
| +0.3 | `periodicity` | BOOL | poll periodically; when FALSE, `custom_trigger` triggers the poll manually |
| +0.4 | `is_modbus` | BOOL | reserved |
| +0.5 | `custom_trigger` | BOOL | manual trigger, reset automatically after a valid response or a timeout |
| +0.6 | `request` | BOOL | reserved |
| +0.7 | `request_fo` | BOOL | reserved |
| +2 | `try_times` | INT | number of consecutive lost responses tolerated, see "Timeout" |
| +4 | `send_DB` | INT | send block number; 0 is initialized to the data block of the poll list |
| +6 | `send_start` | INT | start byte of the request in the send block, must be even |
| +8 | `recv_DB` | INT | receive block number |
| +10 | `recv_start` | INT | start byte of the receive area in the receive block |
| +12 | `status` | WORD | reserved |
| +14 | `wait_count` | INT | wait counter, written by the block |

### Request

| Offset | Member | Type | Description |
|---|---|---|---|
| +0 | `MBAP_seq` | WORD | transaction ID, written by the block: 1000 + poll index |
| +2 | `MBAP_protocol` | WORD | protocol ID, the block writes 0 |
| +4 | `MBAP_length` | WORD | number of bytes from `unit_ID` on, 6 for read commands |
| +6 | `unit_ID` | BYTE | unit ID |
| +7 | `func_code` | BYTE | Modbus function code |
| +8 | `address` | WORD | start address |
| +10 | `data` | WORD | value to write for function codes 5 and 6, quantity for the others |
| +12 | | BYTE | function codes 15 and 16 only: number of data bytes that follow |
| +13 | | BYTE array | function codes 15 and 16 only: data to write |

For function codes 15 and 16, `MBAP_length` is 7 + number of data bytes to write.

### Receive area

| Offset | Type | Description |
|---|---|---|
| +0.0 | BOOL | device working |
| +0.1 | BOOL | device data invalid |
| +0.2 | BOOL | data received: set by the call that receives a valid response, reset by the next call. Read it after the call of the block, in the same cycle |
| +0.3 | BOOL | poll paused |
| +1 | BYTE | unit ID |
| +2 | BYTE | Modbus function code |
| from +3 | BYTE array | the response after the function code. For read commands, +3 is the number of data bytes and the data starts at +4 |

Make the receive area long enough, as the block does not check its bounds: a read command needs 4 + number of data bytes, a write command 7 bytes.

## Processing logic

### Polling

- One poll is sent every `interval_time`, in turn. The period of each poll is about `interval_time` × number of polls that are not paused.
- A poll is paused when `enable` is FALSE, or when both `periodicity` and `custom_trigger` are FALSE: it is skipped, its wait counter and timeout are cleared, and the working and invalid flags and the data in the receive area are kept.
- When all polls are paused, nothing is sent.
- A manually triggered poll is sent again each time its turn comes, until a valid response or a timeout, so the same write command may be sent more than once.

### Receiving

- TCP does not keep message boundaries: one receive may hold several responses, or only part of one. The block collects the received bytes and takes complete frames out of them by `MBAP_length`. Bytes that do not start with a valid MBAP header (protocol ID 0, `MBAP_length` 3 to 254) are dropped, and so is an incomplete frame that is still incomplete after a whole `interval_time`.
- The transaction ID of the response identifies the poll, and the data is written to the receive area of that poll. A response whose transaction ID belongs to no poll is dropped.
- A response is valid when its `MBAP_length` is greater than 3 and its function code equals that of the request: the working flag is set, the invalid flag, the wait counter and the timeout are cleared, and `custom_trigger` is reset.
- Any other response (e.g. a Modbus exception response) sets the invalid flag and clears the working flag at once. The wait counter is not cleared, and the data in the receive area is kept.

### Timeout

- The wait counter of a poll counts its requests that got no valid response; it increases by 1 each time the poll is sent.
- One `interval_time` after a request, the poll times out when its wait counter exceeds `try_times`, i.e. when `try_times` + 1 consecutive requests got no valid response. The invalid flag is then set, and the working flag and `custom_trigger` are reset.
- `try_times` is therefore the number of consecutive lost responses that is tolerated, independent of the number of polls.

## Usage requirements

- `interval_time` should be longer than the response time of the device. A response that arrives after the next inquiry has started still goes to the correct receive area, but the poll may already have been counted as unanswered.

## Call example

This is an SCL example for Step 7 V5.5. It connects to `192.168.0.10:502`, reads holding registers periodically and writes one register on a manual trigger.

1. Create the instance data block of the connection:

    ```Pascal
    DATA_BLOCK "MT01" "MT_Poll"
    BEGIN
        TCON_Parameters.id := W#16#1;               // connection ID, different for each connection
        TCON_Parameters.local_device_id := B#16#2;  // device ID of the local communication interface
        TCON_Parameters.rem_tsap_id_len := B#16#2;
        TCON_Parameters.rem_staddr[1] := B#16#C0;   // 192
        TCON_Parameters.rem_staddr[2] := B#16#A8;   // 168
        TCON_Parameters.rem_staddr[3] := B#16#0;    // 0
        TCON_Parameters.rem_staddr[4] := B#16#A;    // 10
        TCON_Parameters.rem_tsap_id[1] := B#16#1;   // port 502, high byte
        TCON_Parameters.rem_tsap_id[2] := B#16#F6;  // port 502, low byte
    END_DATA_BLOCK
    ```

1. Create the receive block and the poll definition block. In this example the symbol address of the receive block `rdata` is DB52:

    ```Pascal
    DATA_BLOCK "rdata"
    STRUCT
        work_OK0    : BOOL ;                  // receive area 1, starts at byte 0
        invalid0    : BOOL ;
        on_receive0 : BOOL ;
        pause0      : BOOL ;
        unit_ID0    : BYTE ;
        func_code0  : BYTE ;
        length0     : BYTE ;
        data0       : ARRAY[0..19] OF BYTE ;  // 10 registers
        work_OK1    : BOOL ;                  // receive area 2, starts at byte 24
        invalid1    : BOOL ;
        on_receive1 : BOOL ;
        pause1      : BOOL ;
        unit_ID1    : BYTE ;
        func_code1  : BYTE ;
        address_H1  : BYTE ;                  // start address
        address_L1  : BYTE ;
        value_H1    : BYTE ;                  // written value
        value_L1    : BYTE ;
    END_STRUCT ;
    BEGIN
    END_DATA_BLOCK

    DATA_BLOCK "MT_polls_DB"
    STRUCT
        MT01 : ARRAY[0..1] OF STRUCT          // poll list, 2 × 16 bytes
            enable         : BOOL := TRUE;
            timeout        : BOOL ;
            continuous     : BOOL := TRUE;
            periodicity    : BOOL := TRUE;
            is_modbus      : BOOL := TRUE;
            custom_trigger : BOOL ;
            request        : BOOL ;
            request_fo     : BOOL ;
            try_times      : INT := 10;
            send_DB        : INT ;            // 0 means this block
            send_start     : INT ;
            recv_DB        : INT ;
            recv_start     : INT ;
            status         : WORD ;
            wait_count     : INT ;
        END_STRUCT ;
        p0_data : STRUCT                      // request, starts at byte 32
            MBAP_seq      : WORD ;
            MBAP_protocol : WORD ;
            MBAP_length   : WORD := W#16#6;
            unit_ID       : BYTE := B#16#1;
            func_code     : BYTE := B#16#3;   // read holding registers
            address       : WORD := W#16#0;
            data          : WORD := W#16#A;   // 10 registers
        END_STRUCT ;
        p1_data : STRUCT                      // request, starts at byte 44
            MBAP_seq      : WORD ;
            MBAP_protocol : WORD ;
            MBAP_length   : WORD := W#16#6;
            unit_ID       : BYTE := B#16#1;
            func_code     : BYTE := B#16#6;   // write single register
            address       : WORD := W#16#10;
            data          : WORD ;            // value to write
        END_STRUCT ;
    END_STRUCT ;
    BEGIN
        MT01[0].send_start := 32;
        MT01[0].recv_DB := 52;
        MT01[0].recv_start := 0;
        MT01[1].periodicity := FALSE;         // manual trigger
        MT01[1].send_start := 44;
        MT01[1].recv_DB := 52;
        MT01[1].recv_start := 24;
    END_DATA_BLOCK
    ```

1. Call the block in the cyclic program, once in every scan cycle:

    ```Pascal
    "MT_Poll"."MT01"(
        interval_time := 200,                 // optional, interval of a single inquiry in ms
        data          := "MT_polls_DB".MT01); // poll list
    ```

1. Trigger the write command once:

    ```Pascal
    "MT_polls_DB".p1_data.data := _word_in_;  // _word_in_ stands for an actual variable
    "MT_polls_DB".MT01[1].custom_trigger := TRUE;
    ```

## Common symptoms

| Symptom | Cause |
|---|---|
| The block does nothing and `reset` stays TRUE | the `data` pointer is wrong: data block number 0, not of type BYTE, or not in a data block |
| All polls time out | no connection; check `local_device_id`, the IP address, the port, `rem_tsap_id_len`, and whether the connection ID is duplicated |
| A response arrives but the data is invalid | the device returns an exception response; check the function code, start address and quantity |
| The CPU stops with a data block access error | a receive or send block does not exist or is too short |
