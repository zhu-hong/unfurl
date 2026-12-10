// 头像规格：把一张脸的每个随机量在生成阶段一次性算完，渲染阶段不再调用随机数。
// 同一组 id + name 必然得到同一份 spec，所以头像不会因为重渲染、刷新或换设备而改变。
// 形状算法移植自 https://github.com/txstc55/ugly-avatar （CC BY-NC 4.0），见 NOTICE.md。

import {
	type EyeGeometry,
	generateBothEyes,
	generateFaceContourPoints,
	generateHairLines0,
	generateHairLines1,
	generateHairLines2,
	generateHairLines3,
	generateMouthShape0,
	generateMouthShape1,
	generateMouthShape2,
	type Point,
	type Rng,
	randomInRange,
} from './shapes'

// FNV-1a 32 位。输入是 UTF-16 码元，跨平台结果一致。
function hashSeed(input: string): number {
	let hash = 0x811c9dc5
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i)
		hash = Math.imul(hash, 0x01000193)
	}
	return hash >>> 0
}

// mulberry32：给定种子的固定随机序列。
function createRng(seed: number): Rng {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let t = state
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

export type AvatarDot = {
	r: number
	cx: number
	cy: number
	strokeWidth: number
}
export type AvatarHair = { points: Point[]; strokeWidth: number }
export type AvatarNose =
	| { kind: 'dots'; left: AvatarDot[]; right: AvatarDot[] }
	| { kind: 'line'; left: Point; right: Point; strokeWidth: number }

export type AvatarSpec = {
	background: string
	faceScale: number
	exhausted: boolean
	face: Point[]
	faceWidth: number
	faceHeight: number
	distanceBetweenEyes: number
	eyeHeightOffset: number
	leftEyeOffset: Point
	rightEyeOffset: Point
	eyes: { left: EyeGeometry; right: EyeGeometry }
	pupilShift: { left: Point; right: Point }
	pupilDots: { left: AvatarDot[]; right: AvatarDot[] }
	hairs: AvatarHair[]
	hairColor: string
	rainbow: { colors: string[]; offset: string } | null
	nose: AvatarNose
	mouth: { points: Point[]; strokeWidth: number }
}

const HAIR_COLORS = [
	'rgb(0, 0, 0)', // Black
	'rgb(44, 34, 43)', // Dark Brown
	'rgb(80, 68, 68)', // Medium Brown
	'rgb(167, 133, 106)', // Light Brown
	'rgb(220, 208, 186)', // Blond
	'rgb(233, 236, 239)', // Platinum Blond
	'rgb(165, 42, 42)', // Red
	'rgb(145, 85, 61)', // Auburn
	'rgb(128, 128, 128)', // Grey
	'rgb(185, 55, 55)', // Fire
	'rgb(255, 192, 203)', // Pastel Pink
	'rgb(255, 105, 180)', // Bright Pink
	'rgb(230, 230, 250)', // Lavender
	'rgb(64, 224, 208)', // Turquoise
	'rgb(0, 191, 255)', // Bright Blue
	'rgb(148, 0, 211)', // Deep Purple
	'rgb(50, 205, 50)', // Lime Green
	'rgb(255, 165, 0)', // Vivid Orange
	'rgb(220, 20, 60)', // Crimson Red
	'rgb(192, 192, 192)', // Silver
	'rgb(255, 215, 0)', // Gold
	'rgb(255, 255, 255)', // White
	'rgb(124, 252, 0)', // Lawn Green
	'rgb(127, 255, 0)', // Chartreuse
	'rgb(0, 255, 127)', // Spring Green
	'rgb(72, 209, 204)', // Medium Turquoise
	'rgb(0, 255, 255)', // Cyan
	'rgb(0, 206, 209)', // Dark Turquoise
	'rgb(32, 178, 170)', // Light Sea Green
	'rgb(95, 158, 160)', // Cadet Blue
	'rgb(70, 130, 180)', // Steel Blue
	'rgb(176, 196, 222)', // Light Steel Blue
	'rgb(30, 144, 255)', // Dodger Blue
	'rgb(135, 206, 235)', // Sky Blue
	'rgb(0, 0, 139)', // Dark Blue
	'rgb(138, 43, 226)', // Blue Violet
	'rgb(75, 0, 130)', // Indigo
	'rgb(139, 0, 139)', // Dark Magenta
	'rgb(153, 50, 204)', // Dark Orchid
	'rgb(186, 85, 211)', // Medium Orchid
	'rgb(218, 112, 214)', // Orchid
	'rgb(221, 160, 221)', // Plum
	'rgb(238, 130, 238)', // Violet
	'rgb(255, 0, 255)', // Magenta
	'rgb(216, 191, 216)', // Thistle
	'rgb(255, 20, 147)', // Deep Pink
	'rgb(255, 69, 0)', // Orange Red
	'rgb(255, 140, 0)', // Dark Orange
	'rgb(255, 165, 0)', // Orange
	'rgb(250, 128, 114)', // Salmon
	'rgb(233, 150, 122)', // Dark Salmon
	'rgb(240, 128, 128)', // Light Coral
	'rgb(205, 92, 92)', // Indian Red
	'rgb(255, 99, 71)', // Tomato
	'rgb(255, 160, 122)', // Light Salmon
	'rgb(220, 20, 60)', // Crimson
	'rgb(139, 0, 0)', // Dark Red
	'rgb(178, 34, 34)', // Fire Brick
	'rgb(250, 235, 215)', // Antique White
	'rgb(255, 239, 213)', // Papaya Whip
	'rgb(255, 235, 205)', // Blanched Almond
	'rgb(255, 222, 173)', // Navajo White
	'rgb(245, 245, 220)', // Beige
	'rgb(255, 228, 196)', // Bisque
	'rgb(255, 218, 185)', // Peach Puff
	'rgb(244, 164, 96)', // Sandy Brown
	'rgb(210, 180, 140)', // Tan
	'rgb(222, 184, 135)', // Burly Wood
	'rgb(250, 250, 210)', // Light Goldenrod Yellow
	'rgb(255, 250, 205)', // Lemon Chiffon
	'rgb(255, 245, 238)', // Sea Shell
	'rgb(253, 245, 230)', // Old Lace
	'rgb(255, 228, 225)', // Misty Rose
	'rgb(255, 240, 245)', // Lavender Blush
	'rgb(250, 240, 230)', // Linen
	'rgb(255, 228, 181)', // Moccasin
	'rgb(255, 250, 250)', // Snow
	'rgb(240, 255, 255)', // Azure
	'rgb(240, 255, 240)', // Honeydew
	'rgb(245, 245, 245)', // White Smoke
	'rgb(245, 255, 250)', // Mint Cream
	'rgb(240, 248, 255)', // Alice Blue
	'rgb(248, 248, 255)', // Ghost White
	'rgb(255, 250, 240)', // Floral White
]

const BACKGROUND_COLORS = [
	'rgb(245, 245, 220)', // Soft Beige
	'rgb(176, 224, 230)', // Pale Blue
	'rgb(211, 211, 211)', // Light Grey
	'rgb(152, 251, 152)', // Pastel Green
	'rgb(255, 253, 208)', // Cream
	'rgb(230, 230, 250)', // Muted Lavender
	'rgb(188, 143, 143)', // Dusty Rose
	'rgb(135, 206, 235)', // Sky Blue
	'rgb(245, 255, 250)', // Mint Cream
	'rgb(245, 222, 179)', // Wheat
	'rgb(47, 79, 79)', // Dark Slate Gray
	'rgb(72, 61, 139)', // Dark Slate Blue
	'rgb(60, 20, 20)', // Dark Brown
	'rgb(25, 25, 112)', // Midnight Blue
	'rgb(139, 0, 0)', // Dark Red
	'rgb(85, 107, 47)', // Olive Drab
	'rgb(128, 0, 128)', // Purple
	'rgb(0, 100, 0)', // Dark Green
	'rgb(0, 0, 139)', // Dark Blue
	'rgb(105, 105, 105)', // Dim Gray
	'rgb(240, 128, 128)', // Light Coral
	'rgb(255, 160, 122)', // Light Salmon
	'rgb(255, 218, 185)', // Peach Puff
	'rgb(255, 228, 196)', // Bisque
	'rgb(255, 222, 173)', // Navajo White
	'rgb(255, 250, 205)', // Lemon Chiffon
	'rgb(250, 250, 210)', // Light Goldenrod Yellow
	'rgb(255, 239, 213)', // Papaya Whip
	'rgb(255, 245, 238)', // Sea Shell
	'rgb(255, 248, 220)', // Cornsilk
	'rgb(255, 255, 240)', // Ivory
	'rgb(240, 255, 240)', // Honeydew
	'rgb(240, 255, 255)', // Azure
	'rgb(240, 248, 255)', // Alice Blue
	'rgb(248, 248, 255)', // Ghost White
	'rgb(255, 250, 250)', // Snow
	'rgb(255, 240, 245)', // Lavender Blush
	'rgb(255, 228, 225)', // Misty Rose
	'rgb(230, 230, 250)', // Lavender
	'rgb(216, 191, 216)', // Thistle
	'rgb(221, 160, 221)', // Plum
	'rgb(238, 130, 238)', // Violet
	'rgb(218, 112, 214)', // Orchid
	'rgb(186, 85, 211)', // Medium Orchid
	'rgb(147, 112, 219)', // Medium Purple
	'rgb(138, 43, 226)', // Blue Violet
	'rgb(148, 0, 211)', // Dark Violet
	'rgb(153, 50, 204)', // Dark Orchid
	'rgb(139, 69, 19)', // Saddle Brown
	'rgb(160, 82, 45)', // Sienna
	'rgb(210, 105, 30)', // Chocolate
	'rgb(205, 133, 63)', // Peru
	'rgb(244, 164, 96)', // Sandy Brown
	'rgb(222, 184, 135)', // Burly Wood
	'rgb(255, 250, 240)', // Floral White
	'rgb(253, 245, 230)', // Old Lace
	'rgb(250, 240, 230)', // Linen
]

// 每个圆点按固定顺序取四个随机量：半径、横向抖动、纵向抖动、线宽。
function makeDots(
	rng: Rng,
	count: number,
	cx: number,
	cy: number,
	baseRadius: number,
	spread: number,
): AvatarDot[] {
	const dots: AvatarDot[] = []
	for (let i = 0; i < count; i++) {
		dots.push({
			r: rng() * 2 + baseRadius,
			cx: cx + rng() * spread - spread / 2,
			cy: cy + rng() * spread - spread / 2,
			strokeWidth: 1.0 + rng() * 0.5,
		})
	}
	return dots
}

export function createAvatarSpec(id: string, name: string): AvatarSpec {
	const rng = createRng(hashSeed(`${id}\u0000${name}`))

	const faceScale = 1.5 + rng() * 0.6
	const exhausted = rng() > 0.8

	const face = generateFaceContourPoints(rng)
	const eyes = generateBothEyes(rng, face.width / 2)

	const distanceBetweenEyes = randomInRange(
		rng,
		face.width / 4.5,
		face.width / 4,
	)
	const eyeHeightOffset = randomInRange(rng, face.height / 8, face.height / 6)
	const leftEyeOffset: Point = [
		randomInRange(rng, -face.width / 20, face.width / 10),
		randomInRange(rng, -face.height / 50, face.height / 50),
	]
	const rightEyeOffset: Point = [
		randomInRange(rng, -face.width / 20, face.width / 10),
		randomInRange(rng, -face.height / 50, face.height / 50),
	]

	// 瞳孔位置取上下眼睑上的一对点做插值。
	const leftInd0 = Math.floor(
		randomInRange(rng, 10, eyes.left.upper.length - 10),
	)
	const rightInd0 = Math.floor(
		randomInRange(rng, 10, eyes.right.upper.length - 10),
	)
	const leftInd1 = Math.floor(
		randomInRange(rng, 10, eyes.left.upper.length - 10),
	)
	const rightInd1 = Math.floor(
		randomInRange(rng, 10, eyes.right.upper.length - 10),
	)
	const leftLerp = randomInRange(rng, 0.2, 0.8)
	const rightLerp = randomInRange(rng, 0.2, 0.8)
	const leftPupilShift: Point = [
		eyes.left.upper[leftInd0][0] * leftLerp +
			eyes.left.lower[leftInd1][0] * (1 - leftLerp),
		eyes.left.upper[leftInd0][1] * leftLerp +
			eyes.left.lower[leftInd1][1] * (1 - leftLerp),
	]
	const rightPupilShift: Point = [
		eyes.right.upper[rightInd0][0] * rightLerp +
			eyes.right.lower[rightInd1][0] * (1 - rightLerp),
		eyes.right.upper[rightInd0][1] * rightLerp +
			eyes.right.lower[rightInd1][1] * (1 - rightLerp),
	]

	const hairCounts: number[] = []
	for (let i = 0; i < 4; i++) {
		hairCounts.push(Math.floor(randomInRange(rng, 0, 50)))
	}
	let hairLines: Point[][] = []
	if (rng() > 0.3) {
		hairLines = generateHairLines0(rng, face.face, hairCounts[0] * 1 + 10)
	}
	if (rng() > 0.3) {
		hairLines = hairLines.concat(
			generateHairLines1(rng, face.face, hairCounts[1] / 1.5 + 10),
		)
	}
	if (rng() > 0.5) {
		hairLines = hairLines.concat(
			generateHairLines2(rng, face.face, hairCounts[2] * 3 + 10),
		)
	}
	if (rng() > 0.5) {
		hairLines = hairLines.concat(
			generateHairLines3(rng, face.face, hairCounts[3] * 3 + 10),
		)
	}
	const hairs: AvatarHair[] = hairLines.map((points) => ({
		points,
		strokeWidth: 0.5 + rng() * 2.5,
	}))

	const rightNoseCenterX = randomInRange(rng, face.width / 18, face.width / 12)
	const rightNoseCenterY = randomInRange(rng, 0, face.height / 5)
	const leftNoseCenterX = randomInRange(rng, -face.width / 18, -face.width / 12)
	const leftNoseCenterY =
		rightNoseCenterY + randomInRange(rng, -face.height / 30, face.height / 20)

	let hairColor = ''
	let rainbow: AvatarSpec['rainbow'] = null
	if (rng() > 0.1) {
		hairColor = HAIR_COLORS[Math.floor(rng() * 10)]
	} else {
		rainbow = {
			colors: [
				HAIR_COLORS[Math.floor(rng() * 10)],
				HAIR_COLORS[Math.floor(rng() * HAIR_COLORS.length)],
				HAIR_COLORS[Math.floor(rng() * HAIR_COLORS.length)],
			],
			offset: `${randomInRange(rng, 0, 100)}%`,
		}
	}

	const mouthChoice = Math.floor(rng() * 3)
	const mouthPoints =
		mouthChoice === 0
			? generateMouthShape0(rng, face.height, face.width)
			: mouthChoice === 1
				? generateMouthShape1(rng, face.height, face.width)
				: generateMouthShape2(rng, face.height, face.width)

	const background =
		BACKGROUND_COLORS[Math.floor(rng() * BACKGROUND_COLORS.length)]
	const mouth = { points: mouthPoints, strokeWidth: 2.7 + rng() * 0.5 }
	const pupilDots = {
		left: makeDots(rng, 10, leftPupilShift[0], leftPupilShift[1], 3.0, 5.0),
		right: makeDots(rng, 10, rightPupilShift[0], rightPupilShift[1], 3.0, 5.0),
	}
	const nose: AvatarNose =
		rng() > 0.5
			? {
					kind: 'dots',
					left: makeDots(rng, 10, leftNoseCenterX, leftNoseCenterY, 1.0, 4.0),
					right: makeDots(
						rng,
						10,
						rightNoseCenterX,
						rightNoseCenterY,
						1.0,
						4.0,
					),
				}
			: {
					kind: 'line',
					left: [leftNoseCenterX, leftNoseCenterY],
					right: [rightNoseCenterX, rightNoseCenterY],
					strokeWidth: 2.5 + rng() * 1.0,
				}

	return {
		background,
		faceScale,
		exhausted,
		face: face.face,
		faceWidth: face.width,
		faceHeight: face.height,
		distanceBetweenEyes,
		eyeHeightOffset,
		leftEyeOffset,
		rightEyeOffset,
		eyes,
		pupilShift: { left: leftPupilShift, right: rightPupilShift },
		pupilDots,
		hairs,
		hairColor,
		rainbow,
		nose,
		mouth,
	}
}
