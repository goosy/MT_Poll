# MT_Poll 的 PLC 测试

[English](README.md) | 简体中文

PC 上运行一个 TCP 代理，PLC 中的测试 FC 通过 7 个 MT_Poll 实例连接它。代理按端口破坏响应，PLC 检查收到的每个字节。只用于发布前测试，应用方不需要。

## 文件

| 文件 | 说明 |
|---|---|
| `tools/test_plan.js` | 测试计划：连接、轮询、寄存器值的算法，PC 端和 PLC 端共用 |
| `tools/fault_server.js` | PC 端：TCP 代理，后面的 es-modbus 只提供正常响应 |
| `tools/gen_tester.js` | 生成 PLC 端，输出到 `s7pro/`（不纳入 git） |

`deno task gen` 写入：

| 文件 | 说明 |
|---|---|
| `s7pro/MT_Test(step7\|pcs7).scl` | 测试 |
| `s7pro/MT_Poll(step7\|pcs7).scl` | 当前检出的 MT_Poll 源文件的副本 |
| `s7pro/symbols.asc` | 符号表，step7 和 pcs7 共用 |

`.scl` 文件为 GBK 编码、CRLF 换行。

## 准备

- PC：安装 [Deno](https://deno.com/)，例如 `winget install DenoLand.Deno`。命令都在仓库根目录运行；首次运行会自动从 npm 下载 `es-modbus` 和 `iconv-lite`，需要联网。
- PLC：带集成 PN 口的 S7-300/400，与 PC 网络互通，至少有 7 个空闲的 TCP 连接。必须是真实 PLC，PLCSIM 不支持开放式用户通信。
- STEP 7 项目：完成硬件组态，按[主 README 的“依赖”](../README.zh-cn.md#依赖)备好 FB63 至 FB66、SFB4 及其符号，另外从 Standard Library 的 System Function Blocks 复制 SFC64（TIME_TCK）。

## 步骤

1. 检出要测试的 MT_Poll 版本，运行 `deno task gen`。它会覆盖上表中的文件，包括在其中手工改过的参数。
1. 在 PC 上运行 `deno task server`，并在防火墙中放行 TCP 端口 502 至 508。`deno task server <端口>` 可改变起始端口；代理本身还占用本机的前一个端口（501）。
1. 导入 `symbols.asc`，依次编译 `MT_Poll(*).scl` 和 `MT_Test(*).scl`。块号有冲突时修改符号表；改了 `MT_Test_Polls` 或 `MT_Test_Recv` 的块号，还要改 `MT_Tester` 中的常量 `POLLS_DB` 或 `RECV_DB`。
1. 在 OB1 中调用 `MT_Tester`，下载。
1. 在线修改 `MT_Test_Config` 中的参数，然后把 `MT_Test_Result.restart` 置为 TRUE。也可以在编译前改 `MT_Test(*).scl` 中的初值，下载后测试自动开始。
1. 约 60 秒后查看结果。

多个长响应可能在同一周期到达，在较慢的 CPU 上会明显延长该周期，注意 OB1 的周期监视时间。

### MT_Test_Config

| 成员 | 默认值 | 说明 |
|---|---|---|
| `server_ip[1..4]` | 192, 168, 0, 1 | PC 的 IP 地址 |
| `first_port` | 502 | 起始端口，其余连接依次加 1 |
| `first_id` | 241 | 起始连接 ID，其余连接依次加 1 |
| `local_device_id` | `B#16#2` | 本地通信接口的设备号，取决于 CPU，对应关系见[主 README](../README.zh-cn.md#输入) |
| `test_time` | 60000 | 测试时间（毫秒） |

## 端口

| 端口 | 模式 | 代理的处理 |
|---|---|---|
| 502 | normal | 原样转发 |
| 503 | duplicate | 每个响应在一次写入中发送两遍 |
| 504 | split | 每个响应拆成 2 至 3 段，间隔 10 至 100 ms |
| 505 | foreign | 每个响应前插入一个事务号不属于任何轮询的帧，随机粘连或分开 |
| 506 | garbage | 每 7 个响应插入一次垃圾字节，会丢失少量响应，但不应超时 |
| 507 | faults | 设备 11 返回异常响应，设备 12 不响应，设备 13 延迟 450 ms（`interval_time` 为 300 ms），其余正常 |
| 508 | paused | 所有轮询都暂停，不应有请求 |

502 至 506 各有 3 个读轮询、1 个手动触发的写轮询、1 个读回写入值的轮询和 1 个暂停的轮询。

除代理制造的故障外，测试还检查：

- 507 上一个读轮询的请求位于其发送块的第 5000 字节；
- 每次测试在收到响应后立即用 `discon_trigger` 断开一次 502 的连接，因此服务器会在该端口报告一次重连。

### 服务器的报告

服务器每 10 秒打印一次收到的请求数，没有新请求时不打印。数字按端口和设备号（unit）统计，从服务器启动起累计。例如：

```
requests since the start of the server
  502 normal: unit 1: 104, unit 2: 36, unit 3: 34
  ...
  508 paused: none
  of paused polls: 0 (must stay 0)
```

- 这是 PLC 发出的请求数，不是测试结果。测试结束后 PLC 仍继续轮询，数字会一直增加。
- 502 至 506：设备 1 有读、写、读回 3 个轮询，请求数约为设备 2、3 的 3 倍。只有 2 倍时，说明没有发出写命令：测试没有在进行，或者写命令在服务器启动之前已经超时。这时把 `restart` 置 TRUE 重新测试。
- 507：设备 12 的写命令只触发一次，超时后停止，所以请求数只比其它设备多几个。
- `of paused polls`：暂停的轮询发出的请求数，必须始终为 0。

## 结果

以下两项都满足才算通过：

- `MT_Test_Result.all_passed` 为 TRUE；
- 服务器的报告中 `of paused polls` 为 0。暂停的轮询是否发出过请求，只有 PC 端能看到。

`MT_Test_Result` 的成员：

- `restart`：置 TRUE 重新测试，并使 `MT_Test_Config` 的修改生效。
- `in_progress`、`done`、`all_passed`。
- `elapsed`、`good_count`：进度，即已运行的毫秒数和所有轮询的正确响应总数，测试进行中一直增加。各轮询的 `good[n]` 也会增加；没有错误时，其余字段直到结束才变。
- `flag_check`：收到响应后立即断开连接时的已收到标志：0 未执行，1 正在断开，2 通过，3 标志仍为 TRUE。`flag_poll` 是被检查的轮询。
- `corrupt_count`：内容错误的响应数。`first_poll`、`first_byte`、`first_expect`、`first_actual` 为第一个错误的轮询、在其接收区中的字节、期望值和实际值；`first_byte` 为 0 表示不该收到的响应。
- `fail_count`、`outcome[n]`：未通过的轮询数，以及每个轮询的结果（1 通过，2 失败）。
- `good[n]`：每个轮询的正确响应数。

轮询号 `n` 的含义列在生成的 `MT_Test(*).scl` 的文件头。各类轮询的判据：

| 类别 | 判据 |
|---|---|
| 读 | 设备号、功能号、字节数和每个寄存器都正确，序号不减；正确响应数达到最低要求；结束时正常、有效、未超时 |
| 写与读回 | 响应回显地址和写入值，`custom_trigger` 已复位，另一个轮询读回同一个值；最低响应数同上 |
| 异常响应 | 数据无效，未超时（`try_times` 设得很大） |
| 不响应 | 数据无效，超时；手动触发的写命令超时后 `custom_trigger` 复位 |
| 暂停 | 暂停标志为 TRUE，没有收到响应，其请求的 MBAP 报文头仍为 `W#16#A5A5` |

另外需要手工检查 CPU 的诊断缓冲区：测试期间不应有区域长度错误（16#2522、16#2523）。
