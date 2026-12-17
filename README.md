# S7 ModbusTCP polling block

English | [简体中文](README.zh-cn.md)

Makes the PLC a ModbusTCP master (client) that polls one remote `IP:port` through the PN interface of the CPU, working through a list of polls in turn. Each connection uses one instance data block and can have several polls; the block establishes the connection and reconnects by itself.

## Files

| File | Description |
|---|---|
| `MT_Poll(step7).scl` | Step 7 (S7-300/400) |
| `MT_Poll(pcs7).scl` | PCS7: same parameters and program logic as the Step 7 version, with attributes added (`S7_shortcut`, `S7_dynamic`, ...) |
| `MT.yaml` | example configuration of connections and polls (YAML) |

## Dependencies

The project needs these standard library blocks:

| Block | Number |
|---|---|
| `TSEND` | FB63 |
| `TRCV` | FB64 |
| `TCON` | FB65 |
| `TDISCON` | FB66 |
| `TON` | SFB4 |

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
| `local_device_id` | `B#16#2` | device ID of the local communication interface, depends on the CPU model, rack and interface |
| `rem_staddr[1..4]` | `192.168.0.1` | remote IP address, one part per byte |
| `rem_tsap_id[1..2]` | `B#16#1, B#16#F6` | remote port, high byte first, 502 by default |
| `rem_tsap_id_len` | `B#16#0` | must be set to `B#16#2` |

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
| +2 | `try_times` | INT | number of intervals before a timeout, see "Timeout" |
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
| +0.2 | BOOL | data received: set by a valid response, reset by a timeout, a pause or an erroneous response |
| +0.3 | BOOL | poll paused |
| +1 | BYTE | unit ID |
| +2 | BYTE | Modbus function code |
| from +3 | BYTE array | the response after the function code. For read commands, +3 is the number of data bytes and the data starts at +4 |

Make the receive area long enough, as the block does not check its bounds: a read command needs 4 + number of data bytes, a write command 7 bytes.

## Processing logic

### Polling

- One poll is sent every `interval_time`, in turn. The period of each poll is about `interval_time` × number of polls that are not paused.
- A poll is paused when `enable` is FALSE, or when both `periodicity` and `custom_trigger` are FALSE: it is skipped, its wait counter is cleared, and the working and invalid flags and the data in the receive area are kept.
- A manually triggered poll is sent again each time its turn comes, until a valid response or a timeout, so the same write command may be sent more than once.

### Receiving

- The transaction ID of the response identifies the poll, and the data is written to the receive area of that poll.
- A response is valid when its protocol ID is 0, its `MBAP_length` is greater than 3 and its function code equals that of the request: the working flag is set, and the invalid flag and the wait counter are cleared.
- Any other response (e.g. a Modbus exception response) sets the invalid flag and clears the working flag at once. The wait counter is not cleared, and the data in the receive area is kept.

### Timeout

- After every `interval_time`, the wait counters of all polls that are not paused increase by 1, not only that of the current poll.
- A poll times out when its wait counter exceeds `try_times`, i.e. after about (`try_times` + 1) × `interval_time` without a valid response. The invalid flag is then set, and the working flag and `custom_trigger` are reset.
- `try_times` must not be less than the number of polls that are not paused, otherwise polls time out even when the communication is normal. To tolerate n consecutive lost responses, `try_times` should be at least number of polls × (n + 1).

## Usage requirements

- **The first poll in the list must be a periodic poll that is always enabled.** When the block skips paused polls and wraps from the end of the list to its start, it does not check again whether the first poll is paused. If the first poll is a write command that has not been triggered, it may still be sent.
- `interval_time` should be longer than the response time of the device. If a response arrives after the next inquiry has started, the data still goes to the correct receive area, but the `custom_trigger` that is reset is that of the current poll.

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
| With many polls, timeouts recur although the communication is normal | `try_times` is less than the number of polls that are not paused |
| A response arrives but the data is invalid | the device returns an exception response; check the function code, start address and quantity |
| A write command is sent without being triggered | the first poll in the list is not a periodic poll that is always enabled |
| The CPU stops with a data block access error | a receive or send block does not exist or is too short |
