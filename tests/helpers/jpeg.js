// 组一张「样子对」的 JPEG（段落齐全、画面资料是编的）：测附带的资料有没有拿掉、宽高有没有查。不是真的照片。
const seg = (m, body) => [0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const text = (s) => [...Buffer.from(s, 'latin1')];
export const APP0 = seg(0xe0, [...text('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
export const EXIF = seg(0xe1, text('Exif\0\0GPS-SECRET-PLACE'));
export const COM = seg(0xfe, text('COMMENT-SECRET'));
export const DQT = seg(0xdb, [0, ...Array(64).fill(1)]);
export const DHT = seg(0xc4, [0, 1, ...Array(15).fill(0), 5]);
export const DRI = seg(0xdd, [0, 4]);
export const sof = ({ m = 0xc0, w = 256, h = 256, bits = 8, n = 3 } = {}) => seg(m, [bits, h >> 8, h & 255, w >> 8, w & 255, n, ...Array.from({ length: n }, (_, i) => [i + 1, 0x11, 0]).flat()]);
export const sos = (data = [0x12, 0xff, 0x00, 0x34, 0x56]) => [...seg(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]), ...data];
export const SOI = [0xff, 0xd8];
export const EOI = [0xff, 0xd9];
export const segment = seg;
export const b64 = (...parts) => Buffer.from(parts.flat()).toString('base64');
export const bytes = (s) => [...Buffer.from(s, 'base64')];
/** 干净的一张：没有附带的资料。 */
export const CLEAN = b64(SOI, DQT, sof(), DHT, sos(), EOI);
/** 同一张，前面夹着拍照地点、备注，后面接着别的东西。 */
export const DIRTY = b64(SOI, APP0, EXIF, COM, DQT, sof(), DHT, sos(), EOI, text('TAIL-SECRET'));
