/**
 * 已废弃：表达层已迁移到 src/core/render.js
 *
 * 新版本的 renderCard / buildCache 需要额外传入 fieldIndex，
 * 因为字段表不再是全局单例，而是由当前领域包提供。
 *
 * 保留此文件仅为避免外部引用立即报错；不要在新代码中引入。
 */

export * from './core/render.js';
