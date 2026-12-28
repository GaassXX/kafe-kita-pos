import { useMemo } from 'react';

// Minimal ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M, Versions 1..10).
// Encodes up to 213 UTF-8 bytes cleanly with zero external dependencies.

interface VersionSpec {
    version: number;
    size: number;
    dataCodewords: number;
    ecPerBlock: number;
    blocks: [number, number][]; // [blockCount, dataCodewordsPerBlock]
    alignments: number[];
}

const VERSIONS_M: VersionSpec[] = [
    { version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, blocks: [[1, 16]], alignments: [] },
    { version: 2, size: 25, dataCodewords: 28, ecPerBlock: 16, blocks: [[1, 28]], alignments: [6, 18] },
    { version: 3, size: 29, dataCodewords: 44, ecPerBlock: 26, blocks: [[1, 44]], alignments: [6, 22] },
    { version: 4, size: 33, dataCodewords: 64, ecPerBlock: 18, blocks: [[2, 32]], alignments: [6, 26] },
    { version: 5, size: 37, dataCodewords: 86, ecPerBlock: 24, blocks: [[2, 43]], alignments: [6, 30] },
    { version: 6, size: 41, dataCodewords: 108, ecPerBlock: 16, blocks: [[4, 27]], alignments: [6, 34] },
    { version: 7, size: 45, dataCodewords: 124, ecPerBlock: 18, blocks: [[4, 31]], alignments: [6, 22, 38] },
    {
        version: 8,
        size: 49,
        dataCodewords: 154,
        ecPerBlock: 22,
        blocks: [
            [2, 38],
            [2, 39],
        ],
        alignments: [6, 24, 42],
    },
    {
        version: 9,
        size: 53,
        dataCodewords: 182,
        ecPerBlock: 22,
        blocks: [
            [3, 36],
            [2, 37],
        ],
        alignments: [6, 26, 46],
    },
    {
        version: 10,
        size: 57,
        dataCodewords: 216,
        ecPerBlock: 26,
        blocks: [
            [4, 43],
            [1, 44],
        ],
        alignments: [6, 28, 50],
    },
];

// GF(256) lookup tables with primitive polynomial 0x11D.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) {
            x ^= 0x11d;
        }
    }
    for (let i = 255; i < 512; i += 1) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
})();

function gfMul(a: number, b: number): number {
    if (a === 0 || b === 0) {
        return 0;
    }
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree: number): Uint8Array {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i += 1) {
        const next = new Uint8Array(poly.length + 1);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j += 1) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
    const gen = rsGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i += 1) {
        const factor = data[i] ^ rem[0];
        rem.copyWithin(0, 1);
        rem[ecCount - 1] = 0;
        if (factor !== 0) {
            for (let j = 0; j < ecCount; j += 1) {
                rem[j] ^= gfMul(gen[j + 1], factor);
            }
        }
    }
    return rem;
}

function encodeDataBits(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
    const bits: number[] = [];
    const pushBits = (val: number, len: number) => {
        for (let i = len - 1; i >= 0; i -= 1) {
            bits.push((val >> i) & 1);
        }
    };

    // Mode indicator: Byte (0100)
    pushBits(0b0100, 4);
    // Character count indicator: 8 bits for versions 1..9, 16 bits for version 10+
    pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
    for (const byte of bytes) {
        pushBits(byte, 8);
    }

    const totalBits = spec.dataCodewords * 8;
    const terminator = Math.min(4, totalBits - bits.length);
    for (let i = 0; i < terminator; i += 1) {
        bits.push(0);
    }
    while (bits.length % 8 !== 0) {
        bits.push(0);
    }

    const codewords = new Uint8Array(spec.dataCodewords);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let b = 0; b < 8; b += 1) {
            byte = (byte << 1) | bits[i + b];
        }
        codewords[idx++] = byte;
    }

    const pad = [0xec, 0x11];
    let padIdx = 0;
    while (idx < spec.dataCodewords) {
        codewords[idx++] = pad[padIdx % 2];
        padIdx += 1;
    }

    return codewords;
}

function buildFinalCodewords(data: Uint8Array, spec: VersionSpec): Uint8Array {
    const dataBlocks: Uint8Array[] = [];
    const ecBlocks: Uint8Array[] = [];
    let offset = 0;

    for (const [count, length] of spec.blocks) {
        for (let b = 0; b < count; b += 1) {
            const slice = data.subarray(offset, offset + length);
            offset += length;
            dataBlocks.push(slice);
            ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
        }
    }

    const maxDataLen = Math.max(...dataBlocks.map((block) => block.length));
    const totalLen = data.length + ecBlocks.length * spec.ecPerBlock;
    const out = new Uint8Array(totalLen);
    let pos = 0;

    for (let i = 0; i < maxDataLen; i += 1) {
        for (const block of dataBlocks) {
            if (i < block.length) {
                out[pos++] = block[i];
            }
        }
    }
    for (let i = 0; i < spec.ecPerBlock; i += 1) {
        for (const block of ecBlocks) {
            out[pos++] = block[i];
        }
    }

    return out;
}

function formatInfoBits(mask: number): number {
    // ECC Level M = 00
    const data = (0b00 << 3) | mask;
    let rem = data << 10;
    for (let i = 4; i >= 0; i -= 1) {
        if (rem & (1 << (i + 10))) {
            rem ^= 0b10100110111 << i;
        }
    }
    return ((data << 10) | rem) ^ 0b101010000010010;
}

function versionInfoBits(version: number): number {
    let rem = version << 12;
    for (let i = 5; i >= 0; i -= 1) {
        if (rem & (1 << (i + 12))) {
            rem ^= 0b1111100100101 << i;
        }
    }
    return (version << 12) | rem;
}

function maskCondition(mask: number, r: number, c: number): boolean {
    switch (mask) {
        case 0:
            return (r + c) % 2 === 0;
        case 1:
            return r % 2 === 0;
        case 2:
            return c % 3 === 0;
        case 3:
            return (r + c) % 3 === 0;
        case 4:
            return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5:
            return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6:
            return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        default:
            return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
}

function penaltyScore(grid: Uint8Array, size: number): number {
    let penalty = 0;
    const at = (r: number, c: number) => grid[r * size + c];

    // Rule 1: 5+ consecutive same-color modules in rows and columns
    for (let r = 0; r < size; r += 1) {
        let runColor = at(r, 0);
        let runLen = 1;
        for (let c = 1; c < size; c += 1) {
            if (at(r, c) === runColor) {
                runLen += 1;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = at(r, c);
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c += 1) {
        let runColor = at(0, c);
        let runLen = 1;
        for (let r = 1; r < size; r += 1) {
            if (at(r, c) === runColor) {
                runLen += 1;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = at(r, c);
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // Rule 2: 2x2 blocks of same color
    for (let r = 0; r < size - 1; r += 1) {
        for (let c = 0; c < size - 1; c += 1) {
            const v = at(r, c);
            if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) {
                penalty += 3;
            }
        }
    }

    // Rule 4: dark module balance
    let dark = 0;
    for (let i = 0; i < grid.length; i += 1) {
        if (grid[i]) dark += 1;
    }
    const percent = (dark * 100) / grid.length;
    penalty += Math.floor(Math.abs(percent - 50) / 5) * 10;

    return penalty;
}

function encodeQrMatrix(text: string): { size: number; modules: Uint8Array } | null {
    const bytes = new TextEncoder().encode(text);
    const spec = VERSIONS_M.find((candidate) => {
        const overhead = candidate.version <= 9 ? 2 : 3;
        return bytes.length + overhead <= candidate.dataCodewords;
    });
    if (!spec) {
        return null;
    }

    const size = spec.size;
    const base = new Uint8Array(size * size);
    const isFunc = new Uint8Array(size * size);

    const setFunc = (r: number, c: number, dark: boolean) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        base[r * size + c] = dark ? 1 : 0;
        isFunc[r * size + c] = 1;
    };

    // Finder patterns + separators
    const drawFinder = (top: number, left: number) => {
        for (let dr = -1; dr <= 7; dr += 1) {
            for (let dc = -1; dc <= 7; dc += 1) {
                const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                setFunc(top + dr, left + dc, inside && (border || center));
            }
        }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    for (const r of spec.alignments) {
        for (const c of spec.alignments) {
            if (isFunc[r * size + c]) continue;
            for (let dr = -2; dr <= 2; dr += 1) {
                for (let dc = -2; dc <= 2; dc += 1) {
                    const dist = Math.max(Math.abs(dr), Math.abs(dc));
                    setFunc(r + dr, c + dc, dist !== 1);
                }
            }
        }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i += 1) {
        setFunc(6, i, i % 2 === 0);
        setFunc(i, 6, i % 2 === 0);
    }

    // Reserve format info cells + dark module
    for (let i = 0; i <= 8; i += 1) {
        if (i !== 6) {
            setFunc(8, i, false);
            setFunc(i, 8, false);
        }
    }
    for (let i = size - 8; i < size; i += 1) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
    }
    setFunc(size - 8, 8, true);

    // Version info for versions 7..10
    if (spec.version >= 7) {
        const vBits = versionInfoBits(spec.version);
        for (let i = 0; i < 18; i += 1) {
            const dark = ((vBits >> i) & 1) === 1;
            const row = Math.floor(i / 3);
            const col = size - 11 + (i % 3);
            setFunc(row, col, dark);
            setFunc(col, row, dark);
        }
    }

    // Place data + EC bits in zigzag order
    const dataCodewords = encodeDataBits(bytes, spec);
    const finalCodewords = buildFinalCodewords(dataCodewords, spec);
    const totalBits = finalCodewords.length * 8;
    let bitIdx = 0;
    let upward = true;

    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let step = 0; step < size; step += 1) {
            const row = upward ? size - 1 - step : step;
            for (let dx = 0; dx < 2; dx += 1) {
                const col = right - dx;
                if (isFunc[row * size + col]) continue;
                let dark = false;
                if (bitIdx < totalBits) {
                    const byte = finalCodewords[bitIdx >> 3];
                    dark = ((byte >> (7 - (bitIdx & 7))) & 1) === 1;
                    bitIdx += 1;
                }
                base[row * size + col] = dark ? 1 : 0;
            }
        }
        upward = !upward;
    }

    // Choose lowest-penalty mask
    let bestGrid = base;
    let bestPenalty = Number.POSITIVE_INFINITY;

    for (let mask = 0; mask < 8; mask += 1) {
        const candidate = base.slice();
        for (let r = 0; r < size; r += 1) {
            for (let c = 0; c < size; c += 1) {
                if (!isFunc[r * size + c] && maskCondition(mask, r, c)) {
                    candidate[r * size + c] ^= 1;
                }
            }
        }

        const fBits = formatInfoBits(mask);
        const setFmt = (r: number, c: number, bitPos: number) => {
            candidate[r * size + c] = (fBits >> bitPos) & 1;
        };

        // Format info copy 1 (around top-left finder)
        for (let i = 0; i <= 5; i += 1) setFmt(8, i, 14 - i);
        setFmt(8, 7, 8);
        setFmt(8, 8, 7);
        setFmt(7, 8, 6);
        for (let i = 0; i <= 5; i += 1) setFmt(5 - i, 8, 5 - i);

        // Format info copy 2 (bottom-left and top-right)
        for (let i = 0; i <= 6; i += 1) setFmt(size - 1 - i, 8, 14 - i);
        for (let i = 0; i <= 7; i += 1) setFmt(8, size - 8 + i, 7 - i);

        const score = penaltyScore(candidate, size);
        if (score < bestPenalty) {
            bestPenalty = score;
            bestGrid = candidate;
        }
    }

    return { size, modules: bestGrid };
}

interface QrCodeSvgProps {
    value: string;
    size?: number;
    label: string;
}

export function QrCodeSvg({ value, size = 180, label }: QrCodeSvgProps) {
    const qr = useMemo(() => encodeQrMatrix(value), [value]);

    if (!qr) {
        return (
            <div className="flex h-40 w-40 items-center justify-center rounded-lg border border-red-200 bg-red-50 p-2 text-center text-xs text-red-700">
                URL terlalu panjang untuk QR
            </div>
        );
    }

    const quietZone = 4;
    const viewSize = qr.size + quietZone * 2;
    const pathParts: string[] = [];

    for (let r = 0; r < qr.size; r += 1) {
        for (let c = 0; c < qr.size; c += 1) {
            if (qr.modules[r * qr.size + c]) {
                pathParts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
            }
        }
    }

    return (
        <svg
            width={size}
            height={size}
            viewBox={`0 0 ${viewSize} ${viewSize}`}
            role="img"
            aria-label={label}
            shapeRendering="crispEdges"
            className="block rounded-lg border border-zinc-200 bg-white"
        >
            <rect width={viewSize} height={viewSize} fill="#ffffff" />
            <path d={pathParts.join('')} fill="#09090b" />
        </svg>
    );
}
