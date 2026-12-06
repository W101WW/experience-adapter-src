/**
 * 已废弃：条件字典已拆分为领域包
 *
 * 读研场景的字段表现在在 src/packs/study.js，
 * 另有 src/packs/housing.js 等其他场景。类型常量见 src/core/types.js。
 *
 * 旧的 type 体系（hard / preference / fact / background）
 * 已改为 kind 体系（resource / fact / value / context / display），
 * 语义更贴近"前提的来源类别"，且与具体领域无关。
 *
 * 保留此文件仅为避免外部引用立即报错；不要在新代码中引入。
 */

export { KIND as TYPE, DISPLAY_ONLY, JUDGEABLE_KINDS as JUDGEABLE_TYPES } from '../core/types.js';
