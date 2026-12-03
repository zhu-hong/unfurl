---
name: go-clean-arch
description: 在本仓库写或改 Go 代码时遵守整洁架构分层，依据 xpzouying/go-clean-arch：domain / usecase / service / repo 的依赖方向、HTTP 与 Wails 两个边界层、DTO/DO/PO 隔离、接口注入与测试。新增后端功能、加 HTTP 接口、调整包结构、评审 Go 代码时使用。
---

# Go 整洁架构

依据 [xpzouying/go-clean-arch](https://github.com/xpzouying/go-clean-arch)。动 Go 代码前先判断它属于哪一层，再决定放哪、依赖谁。

## 依赖方向

- 内层不依赖外层：`domain` 不 import `usecase`、`service`、`api`、`repo`。
- `usecase` 只依赖 `domain` 和它自己定义的接口，不 import repo 的具体实现。
- 接口由使用方定义，实现在外层（repo）。
- HTTP 和 Wails 都是外层边界，只做参数转换、校验和调用 usecase，不写业务逻辑。
- 组装全部放在入口 `main.go`，显式构造、显式注入。

## 目录约定

```
main.go               组合根：初始化、依赖注入、启动 Wails / HTTP
api/                  HTTP 协议层：DTO、路由注册、请求响应序列化
internal/server/      HTTP Server 的构造与生命周期：监听、优雅退出
internal/service/     Wails 服务边界：参数转换/校验、调 usecase、组装返回
internal/domain/      领域对象、值对象、领域服务；充血模型，按子领域分包
internal/usecase/     用例编排，只调用 domain 和接口
internal/repo/        数据实现（文件、SQLite、RPC、缓存）；PO 只做存储映射
pkg/                  可复用工具，尽量不引第三方依赖
```

## HTTP 层

- `api` 只处理协议：解析请求、做参数校验、调 usecase、序列化响应，不直接碰 repo。
- 路由注册集中在 `api`，`internal/server` 只负责启动、停止和把路由挂上去，不写业务。
- HTTP DTO 和 Wails DTO 分开定义，即使字段一模一样，职责不同。
- handler 把 usecase 的错误映射成状态码，不把内部错误细节原样吐给客户端。
- 用 `httptest` 测请求/响应序列化和状态码，不启动真实端口。

## 数据对象

- DTO：Wails 绑定层或 HTTP 层的入参出参，无业务逻辑。
- DO：领域对象，带业务行为。
- PO：持久化对象，贫血模型，只映射存储结构。
- 三类对象不复用同一个 struct。DTO→DO 用 assembler，DO→PO 用 converter。
- 转换代码必须有单元测试，字段多的时候尤其要有。

## 接口与注入

- repo 接口放在使用方（domain 或 usecase），`internal/repo` 只提供实现。
- `main.go` 里显式构造依赖树；依赖只有两三个时不要引入 wire，数量上来再考虑。
- service 和 HTTP handler 只拿接口，不拿具体类型。

## 测试

- 用 gomock 或 mockery + testify 对接口做 mock。
- 领域逻辑、用例、对象转换都要有测试；测试不碰真实存储和外部服务。
- 用例覆盖正常路径和至少一个失败路径；HTTP 层用 `httptest` 覆盖序列化。

## 边界

- 不为分层而分层：只在一个地方用的逻辑不要提前抽接口。
- 新增包前先确认层级；出现跨层 import，说明设计有问题，先改结构再写代码。
- 错误向上返回并带上上下文，不在内层打日志又返回同一个错误。
