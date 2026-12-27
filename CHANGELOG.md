# Changelog

## v1.7 - 2026-12-27

Responses are taken from the TCP stream frame by frame, and the polling and
timeout logic is corrected. The parameters, the poll list and the receive area
keep their layout, but the instance DBs do not, and `try_times` and the
received flag behave differently: see Changed before upgrading.

### Added

- `MT_Poll(pcs7).scl`: a PCS7 version with the same parameters and program
  logic, and the attributes `S7_shortcut`, `S7_dynamic` and `S7_link` on
  `interval_time` and `reset`.
- README in English and Chinese, with the required library blocks and the
  `local_device_id` of each CPU.
- PLC test (Deno, see `tools/README.md`): `deno task server` runs a TCP proxy
  that duplicates, splits, delays and drops responses and inserts foreign
  frames and garbage; `deno task gen` generates the test program for Step 7
  and PCS7.

### Changed

- **Breaking:** `MT_Poll.scl` is renamed to `MT_Poll(step7).scl`.
- **Breaking:** the layout of the instance DBs has changed. Generate all
  instance DBs again and download them together with the block.
- **Breaking:** `try_times` is the number of consecutive lost responses a poll
  tolerates, whatever the number of polls. It used to count the intervals of
  all polls. With the same value and several polls, a timeout is now reported
  later: after about (`try_times` + 1) × number of active polls ×
  `interval_time`. Reduce `try_times` where that is too long.
- **Breaking:** the received flag (+0.2 of the receive area) lasts for one
  call: read it in the same cycle, after the call of the block. It used to stay
  set until a timeout, a pause or a wrong response.
- When all polls are paused, no request is sent.
- The block title and the comments are in English.

### Fixed

- Several responses in one receive, or a response split over several, were
  misread. A wrong transaction ID could make the block access an area outside
  the poll list and cause area length errors (16#2522, 16#2523). Frames with a
  foreign transaction ID or an invalid MBAP header are now dropped.
- A paused first poll of the list could still be asked, so a write command
  that was not triggered could be sent.
- A late response reset `custom_trigger` of the current poll instead of its
  own.
- With `try_times` less than the number of active polls, polls timed out
  although the communication was good.
- With no poll selected (after a reset, or with all polls paused), an MBAP header
  was still written into the send area of a poll. With a blank spare entry this
  could overwrite the poll list.
- The send pointer was computed in INT and could be wrong for a request at byte
  4096 or later of its send block.
- The received flag stayed set for a second call when the connection was being
  closed (`discon_trigger` or `reset`) in the next call.

## v1.7 - 2026-12-27 (中文)

从 TCP 字节流中逐帧取出响应，并修正轮询和超时逻辑。参数、轮询列表和接收区的
布局不变，但背景块的布局已改变，`try_times` 和已收到标志的含义也不同：升级前请看
“变更”。

### 新增

- `MT_Poll(pcs7).scl`：PCS7 版，参数和程序逻辑相同，`interval_time` 和 `reset`
  带有 `S7_shortcut`、`S7_dynamic`、`S7_link` 属性。
- 中英文 README，列出所需的标准库块和各型号 CPU 的 `local_device_id`。
- PLC 测试（Deno，见 `tools/README.zh-cn.md`）：`deno task server` 运行一个 TCP
  代理，对响应进行重复、拆分、延迟、丢弃，并插入外来帧和垃圾字节；
  `deno task gen` 生成 Step 7 和 PCS7 的测试程序。

### 变更

- **不兼容：** `MT_Poll.scl` 改名为 `MT_Poll(step7).scl`。
- **不兼容：** 背景块的布局已改变。需重新生成所有背景块，并与功能块一起下载。
- **不兼容：** `try_times` 改为一个轮询容许连续丢失的响应次数，与轮询个数无关；
  以前按所有轮询的间隔计数。同样的值在有多个轮询时，超时会比以前报得晚，约为
  (`try_times` + 1) × 未暂停的轮询个数 × `interval_time`。觉得太长时应减小
  `try_times`。
- **不兼容：** 已收到标志（接收区 +0.2）只保持一次调用：应在同一周期内、调用功能块
  之后读取。以前一直保持到超时、暂停或收到错误响应。
- 所有轮询都暂停时，不发送任何请求。
- 块标题和注释改为英文。

### 修复

- 一次接收包含多个响应，或一个响应分多次收到时，会被错误解析。错误的事务号会使
  功能块访问轮询列表以外的区域，引起区域长度错误（16#2522、16#2523）。现在事务号
  不属于任何轮询或 MBAP 报文头无效的帧会被丢弃。
- 列表的第一个轮询暂停时仍可能被询问，因此没有触发的写命令可能被发送。
- 迟到的响应复位的是当前轮询的 `custom_trigger`，而不是它自己的。
- `try_times` 小于未暂停的轮询个数时，通讯正常也会超时。
- 没有选中轮询时（复位后，或所有轮询都暂停），仍向某个轮询的发送区写入 MBAP
  报文头。列表中有空白备用项时，可能改写轮询列表。
- 发送指针按 INT 计算，请求位于发送块第 4096 字节及以后时可能出错。
- 下一次调用正在断开连接（`discon_trigger` 或 `reset`）时，已收到标志会多保持一次
  调用。
