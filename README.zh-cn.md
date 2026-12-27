# S7 ModbusTCP 轮询功能块

[English](README.md) | 简体中文

让 PLC 作为 ModbusTCP 主站（客户端），通过 CPU 的 PN 口按列表依次轮询一个远程 `IP:端口`。每个连接使用一个背景数据块，一个连接下可以有多个轮询；连接的建立和断线重连由功能块自动完成。

## 文件

| 文件 | 说明 |
|---|---|
| `MT_Poll(step7).scl` | Step 7（S7-300/400） |
| `MT_Poll(pcs7).scl` | PCS7，参数和程序逻辑与 Step 7 版相同，增加了 `S7_shortcut`、`S7_dynamic` 等属性 |
| `MT.yaml` | 连接与轮询的配置示例，供 SCL 代码生成工具 [S7_SCL_Gen](https://github.com/goosy/S7_SCL_Gen) 使用；直接使用功能块时不需要 |
| `tools/`、`deno.json` | 发布前的 PLC 测试，见 [tools/README.zh-cn.md](tools/README.zh-cn.md)；使用功能块时不需要 |

## 依赖

CPU 须为带集成 PN 口、支持开放式用户通信的 S7-300/400。每个 MT_Poll 实例占用一个 TCP 连接，可用的连接数见 CPU 的技术数据。

项目中需要有以下块，从 STEP 7 的 Standard Library 复制：

| 符号 | 块 | 库中的位置 |
|---|---|---|
| `TSEND` | FB63 | Communication Blocks |
| `TRCV` | FB64 | Communication Blocks |
| `TCON` | FB65 | Communication Blocks |
| `TDISCON` | FB66 | Communication Blocks |
| `TON` | SFB4 | System Function Blocks |

源文件按符号名引用这些块，编译前符号表中须有上表的符号，并为 `MT_Poll` 分配一个空闲的 FB 号，例如 FB344。

## 参数

### 输入

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `TCON_Parameters` | STRUCT | 见下表 | TCON 连接参数，一般在背景数据块中设定 |
| `interval_time` | DINT | `200` | 单次询问的间隔时间（毫秒） |
| `data` | ANY | | 轮询列表数据区，见“轮询列表” |

`data` 每次调用都必须给出，不能省略：功能块在发送时会改写背景数据块中的这个指针。

`TCON_Parameters` 中需要按连接设定的成员如下，其余成员保持默认值：

| 成员 | 默认值 | 说明 |
|---|---|---|
| `id` | `W#16#1` | 连接 ID，同一 CPU 内每个连接必须不同 |
| `local_device_id` | `B#16#2` | 本地通信接口的设备号，取决于 CPU 型号、机架和接口，见下表 |
| `rem_staddr[1..4]` | `192.168.0.1` | 远程 IP 地址，每字节一段 |
| `rem_tsap_id[1..2]` | `B#16#1, B#16#F6` | 远程端口，高字节在前，默认 502 |
| `rem_tsap_id_len` | `B#16#0` | 必须设为 `B#16#2` |

`local_device_id` 与 CPU 的对应关系（使用 CPU 集成的 PN 口）：

| CPU | 接口 | `local_device_id` |
|---|---|---|
| IM151-8 PN/DP | | `B#16#1` |
| CPU 31x-2 PN/DP、CPU 314C-2 PN/DP、IM154-8 PN/DP | | `B#16#2` |
| CPU 317-2 PN/DP | X2 | `B#16#2` |
| CPU 317-2 PN/DP | X4 | `B#16#4` |
| CPU 315T-3 PN/DP、CPU 317T-3 PN/DP、CPU 317TF-3 PN/DP | | `B#16#3` |
| CPU 319-3 PN/DP | X3 | `B#16#3` |
| CPU 319-3 PN/DP | X4 | `B#16#4` |
| CPU 412-2 PN、CPU 414-3 PN/DP、CPU 416-3 PN/DP | | `B#16#5` |
| CPU 412-5H、414-5H、416-5H、417-5H PN/DP | X5 | 机架 0：`B#16#5`，机架 1：`B#16#15` |
| CPU 410-5H | X5 | 机架 0：`B#16#5`，机架 1：`B#16#15` |
| CPU 410-5H | X8 | 机架 0：`B#16#8`，机架 1：`B#16#18` |

接口编号和机架号可在硬件组态中看到。

### 输入输出

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `reset` | BOOL | `TRUE` | 重新初始化：重新读取轮询列表并重建连接，完成后自动复位 |
| `discon_trigger` | BOOL | `FALSE` | 断开 TCP 连接，自动复位，之后自动重连 |
| `con_trigger` | BOOL | `FALSE` | 建立 TCP 连接触发器，由功能块控制 |
| `send_trigger` | BOOL | `FALSE` | 发送触发器，由功能块控制 |
| `recv_trigger` | BOOL | `TRUE` | 接收触发器，由功能块控制 |
| `on_poll` | BOOL | `FALSE` | 正处于单次询问中，由功能块控制 |

修改轮询列表的位置、个数或连接参数后，需要置位 `reset`。

## 数据结构

### 轮询列表

`data` 指向数据块中一段连续的轮询定义，每个轮询占 16 字节。指针须为 BYTE 类型，字节数为 16 × 轮询个数；在 SCL 中直接传入结构数组即可。

| 偏移 | 成员 | 类型 | 说明 |
|---|---|---|---|
| +0.0 | `enable` | BOOL | 允许本轮询 |
| +0.1 | `timeout` | BOOL | 通讯超时，由功能块写入 |
| +0.2 | `continuous` | BOOL | 保留 |
| +0.3 | `periodicity` | BOOL | 周期性询问，为 FALSE 时由 `custom_trigger` 手动触发 |
| +0.4 | `is_modbus` | BOOL | 保留 |
| +0.5 | `custom_trigger` | BOOL | 手动触发，收到有效响应或超时后自动复位 |
| +0.6 | `request` | BOOL | 保留 |
| +0.7 | `request_fo` | BOOL | 保留 |
| +2 | `try_times` | INT | 容许连续丢失的响应次数，见“超时” |
| +4 | `send_DB` | INT | 发送块号，为 0 时初始化为轮询列表所在的数据块 |
| +6 | `send_start` | INT | 请求报文在发送块中的起始字节，必须为偶数 |
| +8 | `recv_DB` | INT | 接收块号 |
| +10 | `recv_start` | INT | 接收区在接收块中的起始字节 |
| +12 | `status` | WORD | 保留 |
| +14 | `wait_count` | INT | 等待计数，由功能块写入 |

### 请求报文

| 偏移 | 成员 | 类型 | 说明 |
|---|---|---|---|
| +0 | `MBAP_seq` | WORD | 事务号，由功能块写入，为 1000 + 轮询序号 |
| +2 | `MBAP_protocol` | WORD | 协议号，由功能块写入 0 |
| +4 | `MBAP_length` | WORD | 从 `unit_ID` 开始的字节数，读命令为 6 |
| +6 | `unit_ID` | BYTE | 设备号 |
| +7 | `func_code` | BYTE | Modbus 功能号 |
| +8 | `address` | WORD | 起始地址 |
| +10 | `data` | WORD | 功能号 5、6 为写入值，其它为数量 |
| +12 | | BYTE | 仅功能号 15、16：后续数据的字节数 |
| +13 | | BYTE 数组 | 仅功能号 15、16：写入的数据 |

功能号 15、16 的 `MBAP_length` 为 7 + 写入数据的字节数。

### 接收区

| 偏移 | 类型 | 说明 |
|---|---|---|
| +0.0 | BOOL | 设备工作正常 |
| +0.1 | BOOL | 设备数据无效 |
| +0.2 | BOOL | 已收到数据：收到有效响应的那次调用置位，下一次调用复位。应在同一周期内、调用功能块之后读取 |
| +0.3 | BOOL | 轮询暂停 |
| +1 | BYTE | 设备号 |
| +2 | BYTE | Modbus 功能号 |
| +3 起 | BYTE 数组 | 响应中功能号之后的内容。读命令时 +3 为数据字节数，+4 起为数据 |

接收区要留足长度，功能块不检查越界：读命令需要 4 + 数据字节数，写命令需要 7 字节。

## 处理逻辑

### 轮询

- 每隔 `interval_time` 询问一个轮询，依次循环。每个轮询的周期约为 `interval_time` × 未暂停的轮询个数。
- `enable` 为 FALSE，或 `periodicity` 和 `custom_trigger` 都为 FALSE 时，该轮询暂停：跳过询问，等待计数和超时标志清零，接收区的正常、无效标志和数据保持不变。
- 所有轮询都暂停时，不发送任何请求。
- 手动触发的轮询在收到有效响应或超时之前，每次轮到都会重新发送，所以同一个写命令可能发送多次。

### 接收

- TCP 不保留报文边界：一次接收可能包含多个响应，也可能只有一个响应的一部分。功能块把收到的字节累积起来，按 `MBAP_length` 逐帧取出完整的响应。不以有效 MBAP 报文头（协议号为 0、`MBAP_length` 为 3 至 254）开始的字节会被丢弃；经过一个完整的 `interval_time` 仍不完整的帧也会被丢弃。
- 按响应的事务号找到对应的轮询，把数据写入它的接收区。事务号不属于任何轮询的响应被丢弃。
- `MBAP_length` 大于 3、功能号与请求一致的响应为有效响应：置设备正常，清除无效标志、等待计数和超时标志，并复位 `custom_trigger`。
- 其它响应（例如 Modbus 异常响应）：立即置数据无效、清除设备正常，不清除等待计数，接收区的数据保持不变。

### 超时

- 等待计数记录一个轮询没有得到有效响应的请求次数，每发送一次该轮询加 1。
- 请求发出一个 `interval_time` 后，等待计数超过 `try_times` 即为超时，也就是连续 `try_times` + 1 次请求没有得到有效响应。此时置数据无效、清除设备正常，并复位 `custom_trigger`。
- 因此 `try_times` 就是容许连续丢失的响应次数，与轮询个数无关。

## 使用要求

- `interval_time` 应大于设备的响应时间。响应在下一个询问开始后才到达时，数据仍写入正确的接收区，但该轮询可能已被计为一次未响应。

## 调用示例

以下为 Step 7 V5.5 中的 SCL 示例：连接 `192.168.0.10:502`，周期性读取保持寄存器，手动触发写一个寄存器。

1. 建立连接的背景数据块：

    ```Pascal
    DATA_BLOCK "MT01" "MT_Poll"
    BEGIN
        TCON_Parameters.id := W#16#1;               // 连接 ID，每个连接必须不同
        TCON_Parameters.local_device_id := B#16#2;  // 本地通信接口的设备号
        TCON_Parameters.rem_tsap_id_len := B#16#2;
        TCON_Parameters.rem_staddr[1] := B#16#C0;   // 192
        TCON_Parameters.rem_staddr[2] := B#16#A8;   // 168
        TCON_Parameters.rem_staddr[3] := B#16#0;    // 0
        TCON_Parameters.rem_staddr[4] := B#16#A;    // 10
        TCON_Parameters.rem_tsap_id[1] := B#16#1;   // 端口 502 高字节
        TCON_Parameters.rem_tsap_id[2] := B#16#F6;  // 端口 502 低字节
    END_DATA_BLOCK
    ```

1. 建立接收块和轮询定义块。本例中接收块 `rdata` 的符号地址为 DB52：

    ```Pascal
    DATA_BLOCK "rdata"
    STRUCT
        work_OK0    : BOOL ;                  // 第 1 个接收区，从字节 0 开始
        invalid0    : BOOL ;
        on_receive0 : BOOL ;
        pause0      : BOOL ;
        unit_ID0    : BYTE ;
        func_code0  : BYTE ;
        length0     : BYTE ;
        data0       : ARRAY[0..19] OF BYTE ;  // 10 个寄存器
        work_OK1    : BOOL ;                  // 第 2 个接收区，从字节 24 开始
        invalid1    : BOOL ;
        on_receive1 : BOOL ;
        pause1      : BOOL ;
        unit_ID1    : BYTE ;
        func_code1  : BYTE ;
        address_H1  : BYTE ;                  // 起始地址
        address_L1  : BYTE ;
        value_H1    : BYTE ;                  // 写入值
        value_L1    : BYTE ;
    END_STRUCT ;
    BEGIN
    END_DATA_BLOCK

    DATA_BLOCK "MT_polls_DB"
    STRUCT
        MT01 : ARRAY[0..1] OF STRUCT          // 轮询列表，2 × 16 字节
            enable         : BOOL := TRUE;
            timeout        : BOOL ;
            continuous     : BOOL := TRUE;
            periodicity    : BOOL := TRUE;
            is_modbus      : BOOL := TRUE;
            custom_trigger : BOOL ;
            request        : BOOL ;
            request_fo     : BOOL ;
            try_times      : INT := 10;
            send_DB        : INT ;            // 0 表示本块
            send_start     : INT ;
            recv_DB        : INT ;
            recv_start     : INT ;
            status         : WORD ;
            wait_count     : INT ;
        END_STRUCT ;
        p0_data : STRUCT                      // 请求报文，从字节 32 开始
            MBAP_seq      : WORD ;
            MBAP_protocol : WORD ;
            MBAP_length   : WORD := W#16#6;
            unit_ID       : BYTE := B#16#1;
            func_code     : BYTE := B#16#3;   // 读保持寄存器
            address       : WORD := W#16#0;
            data          : WORD := W#16#A;   // 10 个寄存器
        END_STRUCT ;
        p1_data : STRUCT                      // 请求报文，从字节 44 开始
            MBAP_seq      : WORD ;
            MBAP_protocol : WORD ;
            MBAP_length   : WORD := W#16#6;
            unit_ID       : BYTE := B#16#1;
            func_code     : BYTE := B#16#6;   // 写单个寄存器
            address       : WORD := W#16#10;
            data          : WORD ;            // 写入值
        END_STRUCT ;
    END_STRUCT ;
    BEGIN
        MT01[0].send_start := 32;
        MT01[0].recv_DB := 52;
        MT01[0].recv_start := 0;
        MT01[1].periodicity := FALSE;         // 手动触发
        MT01[1].send_start := 44;
        MT01[1].recv_DB := 52;
        MT01[1].recv_start := 24;
    END_DATA_BLOCK
    ```

1. 在循环执行的程序中调用，每个扫描周期都要调用一次：

    ```Pascal
    "MT_Poll"."MT01"(
        interval_time := 200,                 // 可选，单次询问的间隔时间（毫秒）
        data          := "MT_polls_DB".MT01); // 轮询列表
    ```

1. 触发一次写命令：

    ```Pascal
    "MT_polls_DB".p1_data.data := _word_in_;  // _word_in_ 表示具体变量
    "MT_polls_DB".MT01[1].custom_trigger := TRUE;
    ```

## 常见现象

| 现象 | 原因 |
|---|---|
| 功能块不工作，`reset` 一直为 TRUE | `data` 指针错误：数据块号为 0、不是 BYTE 类型或不在数据块中 |
| 所有轮询都超时 | 连接没有建立，检查 `local_device_id`、IP、端口、`rem_tsap_id_len`，以及连接 ID 是否重复 |
| 收到响应但数据无效 | 设备返回异常响应，检查功能号、起始地址和数量 |
| CPU 因数据块访问错误停机 | 接收块或发送块不存在，或长度不足 |
