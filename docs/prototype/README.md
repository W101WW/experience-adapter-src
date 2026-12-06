# 前期原型 · 这条回答适合你吗

这三个文件是知乎黑客松 S3 前期原型的完整交互演示，原先放在独立仓库
`W101WW/experience-adapter`，现已并入本仓库，不再单独维护。

演示地址：https://w101ww.github.io/experience-adapter-src/prototype/

| 文件 | 说明 |
|---|---|
| `index.html` | 原型介绍页，含桌面版 / 手机版入口 |
| `desktop.html` | 模拟知乎网页版：6 个问题，右侧浮窗三态切换（小卡 → 面板 → 收起） |
| `mobile.html` | 模拟知乎 App：底部吸附条唤起半屏抽屉 |

页面为自包含单文件，无外部请求，双击即可打开。演示里的问题、回答和账号都是
为展示交互而构造的样本，不是知乎真实数据。完成版见 `versions/kanshan/`。
