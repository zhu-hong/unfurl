# ugly-avatar 移植说明

本目录的脸型、眼睛、头发、嘴部几何移植自 [txstc55/ugly-avatar](https://github.com/txstc55/ugly-avatar)，作者 Xuan Tang。

- 原项目许可证：[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)，要求署名、禁止商业用途。
- 本项目是自用工具，按非商业用途使用。
- 改动：Vue 模板与 `Math.random()` 改为 TypeScript 与种子随机数（`id` + `name` 决定同一张脸），渲染改为 React SVG 组件；原站每次生成随机的行为已去掉。
- 若要商用，必须删除本目录并自行实现。
