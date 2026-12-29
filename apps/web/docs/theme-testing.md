# 主题测试

守住深 / 浅主题下的颜色正确性。分两层：静态契约 + 运行时实测。

## 运行

```bash
# 静态契约检查（无需启动服务，约 1 秒）
pnpm --filter @lifeos/web test:theme

# 运行时测试（需先 pnpm dev，约 1.5 分钟）
pnpm --filter @lifeos/web test:theme:e2e
```

运行时测试需要 playwright：

```bash
pnpm add -D playwright
# 或指定已有安装位置
PLAYWRIGHT_PATH=/path/to/node_modules/playwright/index.mjs pnpm --filter @lifeos/web test:theme:e2e
```

## 两层各自守什么

**静态契约**（`scripts/check-theme-contract.mjs`）
- `styles/*.css` 除 `tokens.css` 外不允许出现硬编码 `rgba()` / `#hex`。写死的颜色必然在某个主题下失效
- 9 个会被 浏览器 reset 注入默认色的选择器（`.page-title` `.kpi-value` `.field-v` 等）必须显式声明 `color`

**运行时测试**（`scripts/test-theme.mjs`）
- 16 个页面 × 18 类文字，逐处计算与实际背景的对比度，要求 ≥ 4.5:1（WCAG AA 正文）
- 正文类文字色必须等于该主题的 `--text` token，捕获"变量切了但组件继承 旧组件默认色"的残留
- `data-theme` / `localStorage` / 切换按钮文案三者一致
- dark → light → dark 连续切换三次，断言无颜色残留

## 这次修复的 bug 为什么需要运行时测试

截图症状：按钮显示「深色」（说明 `mode === 'light'`），但背景是深色、标题文字发暗。

实测发现 `--bg` / `--text` 变量都切换正确，但 `.page-title` 的计算色是 `rgba(0, 0, 0, 0.88)`——旧组件的默认色。静态检查抓不到（选择器存在、语法正确），只有实测计算样式才能发现。

修复后运行时测试又抓出两个静态检查漏掉的：
- `.side-name` 侧栏字标在深色下对比度 1.25:1
- 浅色下 `.nav-item` 选中态只有 2.04:1（`#d9a400` 在 `#f4f3ef` 上不够深）

## 颜色约定

- `--yellow` 用于**边框、填充、背景**（图形元素）
- `--yellow-ink` 用于**文字**。浅色下它比 `--yellow` 更深（`#8a6800`），因为柠檬黄在浅底上对比度不足
- 深色下两者相同（`#ffe600` 在深底上本身够用）

这条约定就是浅色主题不是"简单反色"的原因。
