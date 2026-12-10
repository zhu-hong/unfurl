// 几何形状移植自 https://github.com/txstc55/ugly-avatar （CC BY-NC 4.0），
// 详见同目录 NOTICE.md。与原实现的唯一区别：所有 Math.random() 换成调用方传入的
// rng()，因此同一组种子必然画出同一张脸。

export type Point = [number, number]
export type Rng = () => number

export function randomInRange(rng: Rng, min: number, max: number): number {
	return rng() * (max - min) + min
}

// 原实现在闭包里写死 Math.random；这里统一走注入的 rng，边界保持原样（max 可小于 min）。
function at<T>(list: T[], index: number): T {
	const length = list.length
	return list[((index % length) + length) % length]
}

export function getEggShapePoints(
	rng: Rng,
	a: number,
	b: number,
	k: number,
	segmentPoints: number,
): Point[] {
	// x^2/a^2 * (1 + ky) + y^2/b^2 = 1
	const result: Point[] = []
	for (let i = 0; i < segmentPoints; i++) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 1.1 / segmentPoints,
				Math.PI / 1.1 / segmentPoints,
			)
		const y = Math.sin(degree) * b
		const x =
			Math.sqrt(((1 - (y * y) / (b * b)) / (1 + k * y)) * a * a) +
			randomInRange(rng, -a / 200.0, a / 200.0)
		result.push([x, y])
	}
	for (let i = segmentPoints; i > 0; i--) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 1.1 / segmentPoints,
				Math.PI / 1.1 / segmentPoints,
			)
		const y = Math.sin(degree) * b
		const x =
			-Math.sqrt(((1 - (y * y) / (b * b)) / (1 + k * y)) * a * a) +
			randomInRange(rng, -a / 200.0, a / 200.0)
		result.push([x, y])
	}
	for (let i = 0; i < segmentPoints; i++) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 1.1 / segmentPoints,
				Math.PI / 1.1 / segmentPoints,
			)
		const y = -Math.sin(degree) * b
		const x =
			-Math.sqrt(((1 - (y * y) / (b * b)) / (1 + k * y)) * a * a) +
			randomInRange(rng, -a / 200.0, a / 200.0)
		result.push([x, y])
	}
	for (let i = segmentPoints; i > 0; i--) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 1.1 / segmentPoints,
				Math.PI / 1.1 / segmentPoints,
			)
		const y = -Math.sin(degree) * b
		const x =
			Math.sqrt(((1 - (y * y) / (b * b)) / (1 + k * y)) * a * a) +
			randomInRange(rng, -a / 200.0, a / 200.0)
		result.push([x, y])
	}
	return result
}

function findIntersectionPoints(
	radian: number,
	a: number,
	b: number,
): { x: number; y: number } {
	// 只检查第一象限：先夹到 0..π/2，再分别与左边、上边求交。
	if (radian < 0) radian = 0
	if (radian > Math.PI / 2) radian = Math.PI / 2
	const m = Math.tan(radian)
	if (Math.abs(radian - Math.PI / 2) < 0.0001) {
		return { x: 0, y: b }
	}
	const y = m * a
	if (y < b) {
		return { x: a, y }
	}
	return { x: b / m, y: b }
}

export function generateRectangularFaceContourPoints(
	rng: Rng,
	a: number,
	b: number,
	segmentPoints: number,
): Point[] {
	const result: Point[] = []
	for (let i = 0; i < segmentPoints; i++) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 11 / segmentPoints,
				Math.PI / 11 / segmentPoints,
			)
		const intersection = findIntersectionPoints(degree, a, b)
		result.push([intersection.x, intersection.y])
	}
	for (let i = segmentPoints; i > 0; i--) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 11 / segmentPoints,
				Math.PI / 11 / segmentPoints,
			)
		const intersection = findIntersectionPoints(degree, a, b)
		result.push([-intersection.x, intersection.y])
	}
	for (let i = 0; i < segmentPoints; i++) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 11 / segmentPoints,
				Math.PI / 11 / segmentPoints,
			)
		const intersection = findIntersectionPoints(degree, a, b)
		result.push([-intersection.x, -intersection.y])
	}
	for (let i = segmentPoints; i > 0; i--) {
		const degree =
			(Math.PI / 2 / segmentPoints) * i +
			randomInRange(
				rng,
				-Math.PI / 11 / segmentPoints,
				Math.PI / 11 / segmentPoints,
			)
		const intersection = findIntersectionPoints(degree, a, b)
		result.push([intersection.x, -intersection.y])
	}
	return result
}

export type FaceContour = {
	face: Point[]
	width: number
	height: number
	center: Point
}

export function generateFaceContourPoints(
	rng: Rng,
	numPoints = 100,
): FaceContour {
	const faceSizeX0 = randomInRange(rng, 50, 100)
	const faceSizeY0 = randomInRange(rng, 70, 100)
	const faceSizeY1 = randomInRange(rng, 50, 80)
	const faceSizeX1 = randomInRange(rng, 70, 100)
	const faceK0 = randomInRange(rng, 0.001, 0.005) * (rng() > 0.5 ? 1 : -1)
	const faceK1 = randomInRange(rng, 0.001, 0.005) * (rng() > 0.5 ? 1 : -1)
	const face0TranslateX = randomInRange(rng, -5, 5)
	const face0TranslateY = randomInRange(rng, -15, 15)
	const face1TranslateY = randomInRange(rng, -5, 5)
	const face1TranslateX = randomInRange(rng, -5, 25)
	const eggOrRect0 = rng() > 0.1
	const eggOrRect1 = rng() > 0.3

	const results0 = eggOrRect0
		? getEggShapePoints(rng, faceSizeX0, faceSizeY0, faceK0, numPoints)
		: generateRectangularFaceContourPoints(
				rng,
				faceSizeX0,
				faceSizeY0,
				numPoints,
			)
	const results1 = eggOrRect1
		? getEggShapePoints(rng, faceSizeX1, faceSizeY1, faceK1, numPoints)
		: generateRectangularFaceContourPoints(
				rng,
				faceSizeX1,
				faceSizeY1,
				numPoints,
			)

	for (let i = 0; i < results0.length; i++) {
		results0[i][0] += face0TranslateX
		results0[i][1] += face0TranslateY
		results1[i][0] += face1TranslateX
		results1[i][1] += face1TranslateY
	}

	const results: Point[] = []
	let centerX = 0
	let centerY = 0
	for (let i = 0; i < results0.length; i++) {
		const blended: Point = [
			results0[i][0] * 0.7 +
				results1[(i + results0.length / 4) % results0.length][1] * 0.3,
			results0[i][1] * 0.7 -
				results1[(i + results0.length / 4) % results0.length][0] * 0.3,
		]
		results.push(blended)
		centerX += blended[0]
		centerY += blended[1]
	}
	centerX /= results.length
	centerY /= results.length
	for (const point of results) {
		point[0] -= centerX
		point[1] -= centerY
	}

	const width = results[0][0] - results[results.length / 2][0]
	const height =
		results[results.length / 4][1] - results[(results.length * 3) / 4][1]
	// 原实现补两个点闭合轮廓，后面的头发、嘴都按这个长度取点。
	results.push(results[0], results[1])
	return { face: results, width, height, center: [0, 0] }
}

function cubicBezier(
	P0: Point,
	P1: Point,
	P2: Point,
	P3: Point,
	t: number,
): Point {
	const mt = 1 - t
	const x =
		mt ** 3 * P0[0] +
		3 * mt ** 2 * t * P1[0] +
		3 * mt * t ** 2 * P2[0] +
		t ** 3 * P3[0]
	const y =
		mt ** 3 * P0[1] +
		3 * mt ** 2 * t * P1[1] +
		3 * mt * t ** 2 * P2[1] +
		t ** 3 * P3[1]
	return [x, y]
}

export type EyeParameters = {
	height_upper: number
	height_lower: number
	P0_upper_randX: number
	P3_upper_randX: number
	P0_upper_randY: number
	P3_upper_randY: number
	offset_upper_left_randY: number
	offset_upper_right_randY: number
	eye_true_width: number
	offset_upper_left_x: number
	offset_upper_right_x: number
	offset_upper_left_y: number
	offset_upper_right_y: number
	offset_lower_left_x: number
	offset_lower_right_x: number
	offset_lower_left_y: number
	offset_lower_right_y: number
	left_converge0: number
	right_converge0: number
	left_converge1: number
	right_converge1: number
}

function generateEyeParameters(rng: Rng, width: number): EyeParameters {
	const height_upper = (rng() * width) / 1.2
	const height_lower = (rng() * width) / 1.2
	const P0_upper_randX = rng() * 0.4 - 0.2
	const P3_upper_randX = rng() * 0.4 - 0.2
	const P0_upper_randY = rng() * 0.4 - 0.2
	const P3_upper_randY = rng() * 0.4 - 0.2
	const offset_upper_left_randY = rng()
	const offset_upper_right_randY = rng()
	const P0_upper: Point = [
		-width / 2 + (P0_upper_randX * width) / 16,
		(P0_upper_randY * height_upper) / 16,
	]
	const P3_upper: Point = [
		width / 2 + (P3_upper_randX * width) / 16,
		(P3_upper_randY * height_upper) / 16,
	]
	const eye_true_width = P3_upper[0] - P0_upper[0]

	const offset_upper_left_x = randomInRange(
		rng,
		-eye_true_width / 10.0,
		eye_true_width / 2.3,
	)
	const offset_upper_right_x = randomInRange(
		rng,
		-eye_true_width / 10.0,
		eye_true_width / 2.3,
	)
	const offset_upper_left_y = offset_upper_left_randY * height_upper
	const offset_upper_right_y = offset_upper_right_randY * height_upper
	const offset_lower_left_x = randomInRange(
		rng,
		offset_upper_left_x,
		eye_true_width / 2.1,
	)
	const offset_lower_right_x = randomInRange(
		rng,
		offset_upper_right_x,
		eye_true_width / 2.1,
	)
	const offset_lower_left_y = randomInRange(
		rng,
		-offset_upper_left_y + 5,
		height_lower,
	)
	const offset_lower_right_y = randomInRange(
		rng,
		-offset_upper_right_y + 5,
		height_lower,
	)
	const left_converge0 = rng()
	const right_converge0 = rng()
	const left_converge1 = rng()
	const right_converge1 = rng()
	return {
		height_upper,
		height_lower,
		P0_upper_randX,
		P3_upper_randX,
		P0_upper_randY,
		P3_upper_randY,
		offset_upper_left_randY,
		offset_upper_right_randY,
		eye_true_width,
		offset_upper_left_x,
		offset_upper_right_x,
		offset_upper_left_y,
		offset_upper_right_y,
		offset_lower_left_x,
		offset_lower_right_x,
		offset_lower_left_y,
		offset_lower_right_y,
		left_converge0,
		right_converge0,
		left_converge1,
		right_converge1,
	}
}

export type EyeGeometry = {
	upper: Point[]
	lower: Point[]
	center: Point
}

export function generateEyePoints(
	rands: EyeParameters,
	width = 50,
): EyeGeometry {
	const P0_upper: Point = [
		-width / 2 + (rands.P0_upper_randX * width) / 16,
		(rands.P0_upper_randY * rands.height_upper) / 16,
	]
	const P3_upper: Point = [
		width / 2 + (rands.P3_upper_randX * width) / 16,
		(rands.P3_upper_randY * rands.height_upper) / 16,
	]
	const P0_lower = P0_upper
	const P3_lower = P3_upper

	const P1_upper: Point = [
		P0_upper[0] + rands.offset_upper_left_x,
		P0_upper[1] + rands.offset_upper_left_y,
	]
	const P2_upper: Point = [
		P3_upper[0] - rands.offset_upper_right_x,
		P3_upper[1] + rands.offset_upper_right_y,
	]
	const P1_lower: Point = [
		P0_lower[0] + rands.offset_lower_left_x,
		P0_lower[1] - rands.offset_lower_left_y,
	]
	const P2_lower: Point = [
		P3_lower[0] - rands.offset_lower_right_x,
		P3_lower[1] - rands.offset_lower_right_y,
	]

	const upperEyelidPoints: Point[] = []
	const upperEyelidPointsLeftControl: Point[] = []
	const upperEyelidPointsRightControl: Point[] = []
	const upperEyelidLeftControlPoint: Point = [
		P0_upper[0] * (1 - rands.left_converge0) +
			P1_lower[0] * rands.left_converge0,
		P0_upper[1] * (1 - rands.left_converge0) +
			P1_lower[1] * rands.left_converge0,
	]
	const upperEyelidRightControlPoint: Point = [
		P3_upper[0] * (1 - rands.right_converge0) +
			P2_lower[0] * rands.right_converge0,
		P3_upper[1] * (1 - rands.right_converge0) +
			P2_lower[1] * rands.right_converge0,
	]
	for (let t = 0; t < 100; t++) {
		upperEyelidPoints.push(
			cubicBezier(P0_upper, P1_upper, P2_upper, P3_upper, t / 100),
		)
		upperEyelidPointsLeftControl.push(
			cubicBezier(
				upperEyelidLeftControlPoint,
				P0_upper,
				P1_upper,
				P2_upper,
				t / 100,
			),
		)
		upperEyelidPointsRightControl.push(
			cubicBezier(
				P1_upper,
				P2_upper,
				P3_upper,
				upperEyelidRightControlPoint,
				t / 100,
			),
		)
	}

	for (let i = 0; i < 75; i++) {
		const weight = ((75.0 - i) / 75.0) ** 2
		upperEyelidPoints[i] = [
			upperEyelidPoints[i][0] * (1 - weight) +
				upperEyelidPointsLeftControl[i + 25][0] * weight,
			upperEyelidPoints[i][1] * (1 - weight) +
				upperEyelidPointsLeftControl[i + 25][1] * weight,
		]
		upperEyelidPoints[i + 25] = [
			upperEyelidPoints[i + 25][0] * weight +
				upperEyelidPointsRightControl[i][0] * (1 - weight),
			upperEyelidPoints[i + 25][1] * weight +
				upperEyelidPointsRightControl[i][1] * (1 - weight),
		]
	}

	const lowerEyelidPoints: Point[] = []
	const lowerEyelidPointsLeftControl: Point[] = []
	const lowerEyelidPointsRightControl: Point[] = []
	const lowerEyelidLeftControlPoint: Point = [
		P0_lower[0] * (1 - rands.left_converge0) +
			P1_upper[0] * rands.left_converge0,
		P0_lower[1] * (1 - rands.left_converge0) +
			P1_upper[1] * rands.left_converge0,
	]
	const lowerEyelidRightControlPoint: Point = [
		P3_lower[0] * (1 - rands.right_converge1) +
			P2_upper[0] * rands.right_converge1,
		P3_lower[1] * (1 - rands.right_converge1) +
			P2_upper[1] * rands.right_converge1,
	]
	for (let t = 0; t < 100; t++) {
		lowerEyelidPoints.push(
			cubicBezier(P0_lower, P1_lower, P2_lower, P3_lower, t / 100),
		)
		lowerEyelidPointsLeftControl.push(
			cubicBezier(
				lowerEyelidLeftControlPoint,
				P0_lower,
				P1_lower,
				P2_lower,
				t / 100,
			),
		)
		lowerEyelidPointsRightControl.push(
			cubicBezier(
				P1_lower,
				P2_lower,
				P3_lower,
				lowerEyelidRightControlPoint,
				t / 100,
			),
		)
	}

	for (let i = 0; i < 75; i++) {
		const weight = ((75.0 - i) / 75.0) ** 2
		lowerEyelidPoints[i] = [
			lowerEyelidPoints[i][0] * (1 - weight) +
				lowerEyelidPointsLeftControl[i + 25][0] * weight,
			lowerEyelidPoints[i][1] * (1 - weight) +
				lowerEyelidPointsLeftControl[i + 25][1] * weight,
		]
		lowerEyelidPoints[i + 25] = [
			lowerEyelidPoints[i + 25][0] * weight +
				lowerEyelidPointsRightControl[i][0] * (1 - weight),
			lowerEyelidPoints[i + 25][1] * weight +
				lowerEyelidPointsRightControl[i][1] * (1 - weight),
		]
	}

	for (let i = 0; i < 100; i++) {
		lowerEyelidPoints[i][1] = -lowerEyelidPoints[i][1]
		upperEyelidPoints[i][1] = -upperEyelidPoints[i][1]
	}

	let eyeCenter: Point = [
		upperEyelidPoints[50][0] / 2.0 + lowerEyelidPoints[50][0] / 2.0,
		upperEyelidPoints[50][1] / 2.0 + lowerEyelidPoints[50][1] / 2.0,
	]
	for (let i = 0; i < 100; i++) {
		lowerEyelidPoints[i][0] -= eyeCenter[0]
		lowerEyelidPoints[i][1] -= eyeCenter[1]
		upperEyelidPoints[i][0] -= eyeCenter[0]
		upperEyelidPoints[i][1] -= eyeCenter[1]
	}
	eyeCenter = [0, 0]

	return {
		upper: upperEyelidPoints,
		lower: lowerEyelidPoints,
		center: eyeCenter,
	}
}

export function generateBothEyes(
	rng: Rng,
	width = 50,
): { left: EyeGeometry; right: EyeGeometry } {
	const randsLeft = generateEyeParameters(rng, width)
	const randsRight: EyeParameters = { ...randsLeft }
	for (const key of Object.keys(randsRight) as (keyof EyeParameters)[]) {
		randsRight[key] += randomInRange(
			rng,
			-randsRight[key] / 2.0,
			randsRight[key] / 2.0,
		)
	}
	const leftEye = generateEyePoints(randsLeft, width)
	const rightEye = generateEyePoints(randsRight, width)

	// 左眼是右眼的镜像。
	for (const points of [leftEye.upper, leftEye.lower]) {
		for (const point of points) point[0] = -point[0]
	}
	return { left: leftEye, right: rightEye }
}

type HairPoint = { x: number; y: number }

function factorial(n: number): number {
	if (n <= 1) return 1
	return n * factorial(n - 1)
}

function binomialCoefficient(n: number, k: number): number {
	return factorial(n) / (factorial(k) * factorial(n - k))
}

function calculateBezierPoint(t: number, controlPoints: HairPoint[]): Point {
	let x = 0
	let y = 0
	const n = controlPoints.length - 1
	for (let i = 0; i <= n; i++) {
		const binCoeff = binomialCoefficient(n, i)
		const a = (1 - t) ** (n - i)
		const b = t ** i
		x += binCoeff * a * b * controlPoints[i].x
		y += binCoeff * a * b * controlPoints[i].y
	}
	return [x, y]
}

function computeBezierCurve(
	controlPoints: HairPoint[],
	numberOfPoints: number,
): Point[] {
	const curve: Point[] = []
	for (let i = 0; i <= numberOfPoints; i++) {
		const t = i / numberOfPoints
		curve.push(calculateBezierPoint(t, controlPoints))
	}
	return curve
}

export function generateHairLines0(
	rng: Rng,
	faceContour: Point[],
	numHairLines = 100,
): Point[][] {
	const contour = faceContour.slice(0, faceContour.length - 2)
	const results: Point[][] = []
	for (let i = 0; i < numHairLines; i++) {
		const numHairPoints = 20 + Math.floor(randomInRange(rng, -5, 5))
		let hairLine: HairPoint[] = []
		let indexOffset = Math.floor(randomInRange(rng, 30, 140))
		for (let j = 0; j < numHairPoints; j++) {
			const point = at(contour, contour.length - (j + indexOffset))
			hairLine.push({ x: point[0], y: point[1] })
		}
		const d0 = computeBezierCurve(hairLine, numHairPoints)
		hairLine = []
		indexOffset = Math.floor(randomInRange(rng, 30, 140))
		for (let j = 0; j < numHairPoints; j++) {
			const point = at(contour, contour.length - (-j + indexOffset))
			hairLine.push({ x: point[0], y: point[1] })
		}
		const d1 = computeBezierCurve(hairLine, numHairPoints)
		const d: Point[] = []
		for (let j = 0; j < numHairPoints; j++) {
			const weight = (j * (1 / numHairPoints)) ** 2
			d.push([
				d0[j][0] * weight + d1[j][0] * (1 - weight),
				d0[j][1] * weight + d1[j][1] * (1 - weight),
			])
		}
		results.push(d)
	}
	return results
}

export function generateHairLines1(
	rng: Rng,
	faceContour: Point[],
	numHairLines = 100,
): Point[][] {
	const contour = faceContour.slice(0, faceContour.length - 2)
	const results: Point[][] = []
	for (let i = 0; i < numHairLines; i++) {
		const numHairPoints = 20 + Math.floor(randomInRange(rng, -5, 5))
		const hairLine: HairPoint[] = []
		let indexStart = Math.floor(randomInRange(rng, 20, 160))
		const first = at(contour, contour.length - indexStart)
		hairLine.push({ x: first[0], y: first[1] })
		for (let j = 1; j < numHairPoints + 1; j++) {
			indexStart = Math.floor(randomInRange(rng, 20, 160))
			const point = at(contour, contour.length - indexStart)
			hairLine.push({ x: point[0], y: point[1] })
		}
		results.push(computeBezierCurve(hairLine, numHairPoints))
	}
	return results
}

export function generateHairLines2(
	rng: Rng,
	faceContour: Point[],
	numHairLines = 100,
): Point[][] {
	const contour = faceContour.slice(0, faceContour.length - 2)
	const results: Point[][] = []
	const pickedIndices: number[] = []
	for (let i = 0; i < numHairLines; i++) {
		pickedIndices.push(Math.floor(randomInRange(rng, 10, 180)))
	}
	// 保留原实现的默认字典序排序，顺序会影响发束的拼接结果。
	pickedIndices.sort()
	for (let i = 0; i < numHairLines; i++) {
		let numHairPoints = 20 + Math.floor(randomInRange(rng, -5, 5))
		const hairLine: HairPoint[] = []
		const indexOffset = pickedIndices[i]
		const lower = randomInRange(rng, 0.8, 1.4)
		const reverse = rng() > 0.5 ? 1 : -1
		for (let j = 0; j < numHairPoints; j++) {
			const powerscale = randomInRange(rng, 0.1, 3)
			const portion =
				(1 - (j / numHairPoints) ** powerscale) * (1 - lower) + lower
			const point = at(contour, contour.length - (reverse * j + indexOffset))
			hairLine.push({ x: point[0] * portion, y: point[1] * portion })
		}
		let d = computeBezierCurve(hairLine, numHairPoints)
		if (rng() > 0.7) d = d.reverse()
		if (results.length === 0) {
			results.push(d)
			continue
		}
		const lastHairPoint =
			results[results.length - 1][results[results.length - 1].length - 1]
		const lastPointsDistance = Math.sqrt(
			(d[0][0] - lastHairPoint[0]) ** 2 + (d[0][1] - lastHairPoint[1]) ** 2,
		)
		if (rng() > 0.5 && lastPointsDistance < 100) {
			results[results.length - 1] = results[results.length - 1].concat(d)
		} else {
			results.push(d)
		}
	}
	return results
}

export function generateHairLines3(
	rng: Rng,
	faceContour: Point[],
	numHairLines = 100,
): Point[][] {
	const contour = faceContour.slice(0, faceContour.length - 2)
	const results: Point[][] = []
	const pickedIndices: number[] = []
	for (let i = 0; i < numHairLines; i++) {
		pickedIndices.push(Math.floor(randomInRange(rng, 10, 180)))
	}
	pickedIndices.sort()
	const splitPoint = Math.floor(randomInRange(rng, 0, 200))
	for (let i = 0; i < numHairLines; i++) {
		const numHairPoints = 30 + Math.floor(randomInRange(rng, -8, 8))
		const hairLine: HairPoint[] = []
		const indexOffset = pickedIndices[i]
		let lower = randomInRange(rng, 1, 2.3)
		if (rng() > 0.9) lower = randomInRange(rng, 0, 1.0)
		const reverse = indexOffset > splitPoint ? 1 : -1
		for (let j = 0; j < numHairPoints; j++) {
			const powerscale = randomInRange(rng, 0.1, 3)
			const portion =
				(1 - (j / numHairPoints) ** powerscale) * (1 - lower) + lower
			const point = at(
				contour,
				contour.length - (reverse * j * 2 + indexOffset),
			)
			hairLine.push({ x: point[0] * portion, y: point[1] * portion })
		}
		results.push(computeBezierCurve(hairLine, numHairPoints))
	}
	return results
}

export function generateMouthShape0(
	rng: Rng,
	faceHeight: number,
	faceWidth: number,
): Point[] {
	// 大 U 形笑嘴，下半部可能填成实心。
	const mouthRightY = randomInRange(rng, faceHeight / 7, faceHeight / 3.5)
	const mouthLeftY = randomInRange(rng, faceHeight / 7, faceHeight / 3.5)
	const mouthRightX = randomInRange(rng, faceWidth / 10, faceWidth / 2)
	const mouthLeftX =
		-mouthRightX + randomInRange(rng, -faceWidth / 20, faceWidth / 20)
	const mouthRight: Point = [mouthRightX, mouthRightY]
	const mouthLeft: Point = [mouthLeftX, mouthLeftY]

	const controlPoint0: Point = [
		randomInRange(rng, 0, mouthRightX),
		randomInRange(rng, mouthLeftY + 5, faceHeight / 1.5),
	]
	const controlPoint1: Point = [
		randomInRange(rng, mouthLeftX, 0),
		randomInRange(rng, mouthLeftY + 5, faceHeight / 1.5),
	]

	const mouthPoints: Point[] = []
	for (let i = 0; i < 1; i += 0.01) {
		mouthPoints.push(
			cubicBezier(mouthLeft, controlPoint1, controlPoint0, mouthRight, i),
		)
	}
	if (rng() > 0.5) {
		for (let i = 0; i < 1; i += 0.01) {
			mouthPoints.push(
				cubicBezier(mouthRight, controlPoint0, controlPoint1, mouthLeft, i),
			)
		}
	} else {
		const yOffsetPortion = randomInRange(rng, 0, 0.8)
		for (let i = 0; i < 100; i += 1) {
			mouthPoints.push([
				mouthPoints[99][0] * (1 - i / 100.0) + mouthPoints[0][0] * (i / 100.0),
				(mouthPoints[99][1] * (1 - i / 100.0) +
					mouthPoints[0][1] * (i / 100.0)) *
					(1 - yOffsetPortion) +
					mouthPoints[99 - i][1] * yOffsetPortion,
			])
		}
	}
	return mouthPoints
}

export function generateMouthShape1(
	rng: Rng,
	faceHeight: number,
	faceWidth: number,
): Point[] {
	// 扁笑嘴，整体缩小后翻转。
	const mouthRightY = randomInRange(rng, faceHeight / 7, faceHeight / 4)
	const mouthLeftY = randomInRange(rng, faceHeight / 7, faceHeight / 4)
	const mouthRightX = randomInRange(rng, faceWidth / 10, faceWidth / 2)
	const mouthLeftX =
		-mouthRightX + randomInRange(rng, -faceWidth / 20, faceWidth / 20)
	const mouthRight: Point = [mouthRightX, mouthRightY]
	const mouthLeft: Point = [mouthLeftX, mouthLeftY]

	const controlPoint0: Point = [
		randomInRange(rng, 0, mouthRightX),
		randomInRange(rng, mouthLeftY + 5, faceHeight / 1.5),
	]
	const controlPoint1: Point = [
		randomInRange(rng, mouthLeftX, 0),
		randomInRange(rng, mouthLeftY + 5, faceHeight / 1.5),
	]

	const mouthPoints: Point[] = []
	for (let i = 0; i < 1; i += 0.01) {
		mouthPoints.push(
			cubicBezier(mouthLeft, controlPoint1, controlPoint0, mouthRight, i),
		)
	}

	const center: Point = [
		(mouthRight[0] + mouthLeft[0]) / 2,
		mouthPoints[25][1] / 2 + mouthPoints[75][1] / 2,
	]
	if (rng() > 0.5) {
		for (let i = 0; i < 1; i += 0.01) {
			mouthPoints.push(
				cubicBezier(mouthRight, controlPoint0, controlPoint1, mouthLeft, i),
			)
		}
	} else {
		const yOffsetPortion = randomInRange(rng, 0, 0.8)
		for (let i = 0; i < 100; i += 1) {
			mouthPoints.push([
				mouthPoints[99][0] * (1 - i / 100.0) + mouthPoints[0][0] * (i / 100.0),
				(mouthPoints[99][1] * (1 - i / 100.0) +
					mouthPoints[0][1] * (i / 100.0)) *
					(1 - yOffsetPortion) +
					mouthPoints[99 - i][1] * yOffsetPortion,
			])
		}
	}
	for (const point of mouthPoints) {
		point[0] -= center[0]
		point[1] -= center[1]
		point[1] = -point[1]
		point[0] = point[0] * 0.6
		point[1] = point[1] * 0.6
		point[0] += center[0]
		point[1] += center[1] * 0.8
	}
	return mouthPoints
}

export function generateMouthShape2(
	rng: Rng,
	faceHeight: number,
	faceWidth: number,
): Point[] {
	// 一个旋转的椭圆嘴。
	const center: Point = [
		randomInRange(rng, -faceWidth / 8, faceWidth / 8),
		randomInRange(rng, faceHeight / 4, faceHeight / 2.5),
	]
	const mouthPoints = getEggShapePoints(
		rng,
		randomInRange(rng, faceWidth / 4, faceWidth / 10),
		randomInRange(rng, faceHeight / 10, faceHeight / 20),
		0.001,
		50,
	)
	const rotation = randomInRange(rng, -Math.PI / 9.5, Math.PI / 9.5)
	for (const point of mouthPoints) {
		const x = point[0]
		const y = point[1]
		point[0] = x * Math.cos(rotation) - y * Math.sin(rotation) + center[0]
		point[1] = x * Math.sin(rotation) + y * Math.cos(rotation) + center[1]
	}
	return mouthPoints
}
