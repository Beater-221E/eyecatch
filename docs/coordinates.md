# 世界坐标与显示设备接入

## 世界与视口

所有世界坐标都按毫米填写。右手系的 +X 向右、+Y 向上、+Z 指向初始观看者。平面及拼接模拟的原点是整体中心，折叠模拟把原点放在完全展开时的纵向中点，并固定上中间面板的位置。相邻面板等高时，双折的原点在折线中心，三折在中间面板中心。手动布局也应当使观察区域围绕原点。

Surface 的四角依次是左下 A、右下 B、左上 C、右上 D。令 R 和 U 为 B−A 和 C−A 的单位向量，N = R × U 指向该面的可观看侧。D = B + C − A，R 和 U 垂直。输入时会验证矩形和宽高比，允许宽高比相对误差 0.01%。顶点书写顺序确定正面，反向的屏幕会因观察者位于背面而跳过。

viewport 是该窗口画布内从左下角起算的 CSS 像素。左上原点的矩形应换成 `y = canvasHeight - top - height`。屏幕像素密度由渲染器统一处理，JSON 中不要再乘 DPR。模拟器先把共享边对齐到绘图缓冲区像素，再计算宽高，避免分数 DPR 下的空行或重叠。手动拓扑直接保留配置坐标，请在目标设备上核对边界。

## 投影

对眼位 E 计算有符号距离 d = N · (E − A)。当 d 为正时，以 near / d 为比例，把 A、B、C 相对于 E 在 R 和 U 上的分量转换到近平面，就得到非对称视锥的四条边。相机位于 E，局部坐标轴为 R、U、N，观察方向为 −N。近平面默认 2 mm，眼睛更近时缩小到距离的一半，远平面默认 5000 mm。共面、背面和零面积输入不绘制。

面上归一化位置 (u, v) 的投影为 NDC (2u−1, 2v−1)，与眼位无关。相接两面要无缝，共享物理边的两端还必须对应相同的画布像素边。分属不同窗口时，比较的是加上各自窗口偏移后的坐标。真实黑边和折痕不属于发光区域，应明确保留。

## 折角与桥接

`hingeChain(panels, angles)` 按从上到下的顺序输入，角度单位为度。每个内角 α 对应向下方向绕 +X 旋转 −(180° − α)。180° 展平，90° 时上面板竖直，下面板从铰链向 +Z 延伸。三折以上按同一规则逐段累积。0° 可表达闭合状态，此时可能不存在能同时看到所有正面的眼位。屏幕之间有物理折痕时，间隙长度平均分给相邻面板。

WebView 宿主可在页面初始化后发送以下事件。角度来自宿主，折痕是已转换到当前画布底部原点、水平贯穿显示区的 CSS 矩形。此例使用宽 390、高 844 的全屏画布，折痕高度 10。没有折痕数组时均分高度。每次尺寸或方向变化后应重新测量，过渡期用上一帧的相对位置。

```js
window.dispatchEvent(new CustomEvent('eyecatch:fold', {
  detail: { angles: [116], creases: [{ x: 0, y: 417, w: 390, h: 10 }] }
}))
```

任意方向、纵向折线、曲面条带或投影墙，可以让适配器直接用 tiled 或 manual 交付矩形片。下例把圆柱面近似为一排弦。每条带物理宽度取弦长，保证视口宽高比一致。

```ts
import { tiled } from '../src/core/topology-builders.ts'
import type { Quad, Vec3 } from '../src/core/types.ts'

const n = 24, width = 1200, height = 600, radius = 600
const step = Math.PI / (3 * n)
const h = 2 * radius * Math.sin(step / 2) * height / (width / n)
function point(i: number, y: number): Vec3 {
  const angle = (i - n / 2) * step
  return [radius * Math.sin(angle), y, radius * (1 - Math.cos(angle))]
}
const rects = Array.from({length:n}, (_,i) => ({ x:i*width/n, y:0, w:width/n, h:height }))
const layout = rects.map((_,i) => {
  const corners: Quad = [point(i,-h/2), point(i+1,-h/2), point(i,h/2), point(i+1,h/2)]
  return { id:'strip-'+i, corners }
})
const topology = tiled(rects, layout)
```

## 交换格式

[JSON Schema](topology.schema.json) 检查基础结构，[manual](../src/core/topology-builders.ts) 检查有限值、唯一标识和矩形约束，然后深复制并冻结快照。加载后由适配器分配本地递增的 revision。可直接查看 [单屏](../tests/fixtures/flat1.json)、[90°](../tests/fixtures/hinge2-90.json)、[116°](../tests/fixtures/hinge2-116.json)、[180°](../tests/fixtures/hinge2-180.json)、[三折](../tests/fixtures/hinge3.json) 和 [四屏](../tests/fixtures/grid4.json) 的输入。示例文件针对 450 × 960 画布，其他尺寸可先从界面导出当前拓扑再改。
