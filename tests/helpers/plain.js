/** 照人看到的字：拿掉换行用的看不见字元（js/ui/dom.js 的 glue）。 */
export const plain = (s) => String(s).split(String.fromCharCode(0x2060)).join('').split(String.fromCharCode(0xa0)).join(' ');
