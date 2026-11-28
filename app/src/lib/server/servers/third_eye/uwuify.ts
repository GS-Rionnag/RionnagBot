/**
 * The text transform of The Third Eye's uwu lock: a port of StarrFox/uwuify 1.3.1 with its
 * smiley, "yu" and stutter options, checked against that library's outputs
 * (tests/fixtures/generate-uwu.py).
 *
 * MIT License, Copyright (c) 2020 StarrFox. Permission is hereby granted, free of charge, to
 * any person obtaining a copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so, subject to
 * the following conditions: The above copyright notice and this permission notice shall be
 * included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED
 * "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 * WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
 * EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
import { SPACE } from './text.ts';

export const SMILEYS: readonly string[] = [
	"(ᵘʷᵘ)",
	"(ᵘﻌᵘ)",
	"(◡ ω ◡)",
	"(◡ ꒳ ◡)",
	"(◡ w ◡)",
	"(◡ ሠ ◡)",
	"(˘ω˘)",
	"(⑅˘꒳˘)",
	"(˘ᵕ˘)",
	"(˘ሠ˘)",
	"(˘³˘)",
	"(˘ε˘)",
	"(˘˘˘)",
	"( ᴜ ω ᴜ )",
	"(„ᵕᴗᵕ„)",
	"(ㅅꈍ ˘ ꈍ)",
	"(⑅˘꒳˘)",
	"( ｡ᵘ ᵕ ᵘ ｡)",
	"( ᵘ ꒳ ᵘ ✼)",
	"( ˘ᴗ˘ )",
	"(ᵕᴗ ᵕ⁎)",
	"*:･ﾟ✧(ꈍᴗꈍ)✧･ﾟ:*",
	"*˚*(ꈍ ω ꈍ).₊̣̇.",
	"(。U ω U。)",
	"(U ᵕ U❁)",
	"(U ﹏ U)",
	"(◦ᵕ ˘ ᵕ◦)",
	"ღ(U꒳Uღ)",
	"♥(。U ω U。)",
	"– ̗̀ (ᵕ꒳ᵕ) ̖́-",
	"( ͡U ω ͡U )",
	"( ͡o ᵕ ͡o )",
	"( ͡o ꒳ ͡o )",
	"( ˊ.ᴗˋ )",
	"(ᴜ‿ᴜ✿)",
	"~(˘▾˘~)",
	"(｡ᴜ‿‿ᴜ｡)",
	"uwu",
	"owo"
];

export type Choose = (options: readonly string[]) => string;

const atRandom: Choose = (options) => options[Math.floor(Math.random() * options.length)];

// Python's idea of a word character, which JavaScript's \w and \b do not share.
const WORD = '\\p{L}\\p{N}_';
const ENDING_ER = new RegExp(`(?<![${WORD}])([${WORD}]{2,})er(?![${WORD}])`, 'giu');
const SPACE_RUNS = new RegExp(`(${SPACE}+)`);
const ONLY_SPACE = new RegExp(`^${SPACE}+$`);

/** The first whole character of a word, and the rest. */
const split = (word: string): [string, string] => {
	const first = String.fromCodePoint(word.codePointAt(0)!);
	return [first, word.slice(first.length)];
};

const addYu = (text: string) =>
	text
		.split(' ')
		.map((word) => {
			if (!word) return ' ';
			const [first, rest] = split(word);
			return first + rest.replace(/u/gi, 'y$&');
		})
		.join(' ');

const soften = (text: string) =>
	text.replace(ENDING_ER, '$1a').replace(/[rl]/g, 'w').replace(/[RL]/g, 'W');

/** Stutters the first of every four words. */
const stutter = (text: string) => {
	let words = 0;
	return text
		.split(SPACE_RUNS)
		.map((part) => {
			if (!part || ONLY_SPACE.test(part)) return part;
			return words++ % 4 === 0 ? `${split(part)[0]}-${part}` : part;
		})
		.join('');
};

const addSmileys = (text: string, choose: Choose) =>
	text
		.split(' ')
		.map((word) => (/[.?!]$/.test(word) ? `${word} ${choose(SMILEYS)}` : word))
		.join(' ');

export function uwuify(text: string, choose: Choose = atRandom): string {
	return text ? addSmileys(stutter(soften(addYu(text))), choose) : '';
}
