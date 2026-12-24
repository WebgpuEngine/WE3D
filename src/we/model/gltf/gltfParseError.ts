/**
 * glTF 解析 / 校验的 error 级异常（RFC-01 §2.2 / RFC-04 §1.4）。
 *
 * error 诊断必须中止加载，异常携带完整 diagnostics 供日志与调试面板读取；
 * warn / info 不抛异常，走 description.diagnostics。
 */
import type { I_GltfDiagnostic } from './extensionValidator';

export class GltfParseError extends Error {
    readonly diagnostics: readonly I_GltfDiagnostic[];

    constructor(diagnostics: readonly I_GltfDiagnostic[]) {
        const first = diagnostics.find((item) => item.severity === 'error');
        const summary = first ? `${first.code}(${first.path}): ${first.message}` : 'glTF 解析失败';
        super(summary);
        this.name = 'GltfParseError';
        this.diagnostics = diagnostics;
    }
}
