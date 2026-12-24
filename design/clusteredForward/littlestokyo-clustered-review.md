# LittlestTokyo · clusteredForward 与 deferRender 性能对照复核

> 本复核已归档为 S3 正式文档，完整分析、证据链、实测数据与复现口径见：
> [S3 · LittlestTokyo 分簇与延迟渲染性能对照复核](../design/WE3D-开发路线图-20261118/s3-clustered-forward/S3-LittlestTokyo-分簇与延迟渲染对照复核.md)。
>
> 结论摘要：0 灯场景下 clusteredForward 无灯可剔除，与 forward 持平属预期；
> deferred 的收益来自 GBuffer 阶段不做光照、抑制 overdraw，两者是不同优化轴。
