/**
 * Draws the picture that opens each README, for this repository and for the ones beside it. A repository keeps a spec
 * and its pictures; this script stays here. Run it from the checkout whose pictures you want:
 *
 *   bun ../vulcan/scripts/readme/draw.ts                    draw every picture of docs/wiki/readme.json
 *   bun ../vulcan/scripts/readme/draw.ts --only <name>      draw one
 *   bun ../vulcan/scripts/readme/draw.ts --spec <file>      read another spec
 *
 * It needs Chrome (BUN_CHROME_PATH names one that is not in a usual place). It fails when a text does not fit, when a
 * font does not load, or when a picture is over the size limit.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const SPEC_FILE = 'docs/wiki/readme.json';
const FONTS = resolve(import.meta.dir, '../../docs/wiki/site/.vitepress/theme/shared/fonts');

const WIDTH = 1280;
const DENSITY = 2;
const QUALITY = 90;
const MAX_KILOBYTES = 150;

/** The root README: the headline in two beats, what it is built on, and a real sample. */
export interface ILargePicture {
  layout: 'large';
  tagline: string;
  headline: [first: string, second: string];
  words: string[];
  /** `lines` may mark a part: {{k:accent}}, {{s:string}}, {{f:bright}}, {{c:dim}}. */
  sample: { title: string; lines: string[] };
}

/** Every other README: the name and one line that says what it is for. */
export interface ISlimPicture {
  layout: 'slim';
  /** A scope before a slash, as in @venizia/ignis, is drawn dim. */
  title: string;
  line: string;
}

export type TPicture = ILargePicture | ISlimPicture;

export interface IReadmeSpec {
  /** The name beside the logo of a large picture. */
  name: string;
  /** Paths are from the folder the script runs in. */
  logo: string;
  output: string;
  /** The colour of the marked text, and the red, green and blue of the light behind it. */
  accent: string;
  glow: [red: number, green: number, blue: number];
  /** By file name, without the extension. */
  pictures: Record<string, TPicture>;
}

export class ReadmePicture {
  static readonly HEIGHTS = { large: 440, slim: 190 };

  static escape(opts: { text: string }): string {
    return opts.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  }

  /** One line of the sample, its marks turned into elements. */
  static lineOf(opts: { line: string }): string {
    return ReadmePicture.escape({ text: opts.line }).replaceAll(
      /\{\{([ksfc]):(.*?)\}\}/g,
      '<i class="$1">$2</i>',
    );
  }

  static htmlOf(opts: {
    spec: IReadmeSpec;
    picture: TPicture;
    logo: string;
    fonts: string;
  }): string {
    const { spec, picture, logo, fonts } = opts;
    const body =
      picture.layout === 'large'
        ? ReadmePicture.largeOf({ name: spec.name, picture, logo })
        : ReadmePicture.slimOf({ picture, logo });

    return `<!doctype html><meta charset="utf-8"><style>${fonts}${ReadmePicture.styleOf({ spec })}</style>
<div class="picture ${picture.layout}">${body}</div>`;
  }

  private static largeOf(opts: { name: string; picture: ILargePicture; logo: string }): string {
    const { name, picture, logo } = opts;
    const [first, second] = picture.headline;
    const words = picture.words.map((word) => {
      return `<span>${ReadmePicture.escape({ text: word })}</span>`;
    });
    const lines = picture.sample.lines.map((line) => {
      return ReadmePicture.lineOf({ line });
    });

    return `<div class="left">
<div class="name"><img src="${logo}">${ReadmePicture.escape({ text: name })}<small>${ReadmePicture.escape({ text: picture.tagline })}</small></div>
<h1 data-fit>${ReadmePicture.escape({ text: first })}<br><i class="k">${ReadmePicture.escape({ text: second })}</i></h1>
<div class="words" data-fit>${words.join('')}</div>
</div>
<div class="sample"><header>${ReadmePicture.escape({ text: picture.sample.title })}</header><pre data-fit>${lines.join('\n')}</pre></div>`;
  }

  private static slimOf(opts: { picture: ISlimPicture; logo: string }): string {
    const title = ReadmePicture.escape({ text: opts.picture.title }).replace(
      /^(@[^/]+\/)/,
      '<i class="c">$1</i>',
    );

    return `<img src="${opts.logo}"><div class="text"><h1 data-fit>${title}</h1>
<p data-fit>${ReadmePicture.escape({ text: opts.picture.line })}</p></div>`;
  }

  private static styleOf(opts: { spec: IReadmeSpec }): string {
    const { accent, glow } = opts.spec;
    const light = glow.join(',');

    return `*{box-sizing:border-box;margin:0}i{font-style:normal}
body{width:${WIDTH}px;background:transparent;font-family:Display;color:#fff}
.picture{overflow:hidden;border-radius:14px;border:1px solid #ffffff24;background:radial-gradient(700px 420px at 8% 0%,rgba(${light},.34),transparent 70%),radial-gradient(620px 420px at 100% 110%,rgba(${light},.22),transparent 70%),#0e0e10}
.k{color:${accent}}.s{color:#a5e3a0}.f{color:#fff}.c{color:#ffffff80}
h1{font-weight:600;white-space:nowrap}
.large{height:${ReadmePicture.HEIGHTS.large}px;display:grid;grid-template-columns:640px 500px;gap:42px;padding:44px 48px}
.left{min-width:0;display:flex;flex-direction:column;justify-content:space-between}
.name{display:flex;align-items:center;gap:14px;font-size:30px;font-weight:600;letter-spacing:.04em}.name img{height:46px}
.name small{font:17px Code;color:#ffffffa6;letter-spacing:0;margin-left:6px;white-space:nowrap}
.large h1{font-size:51px;line-height:1.12;letter-spacing:-.025em}
.words{display:flex;gap:10px}.words span{font:16px Code;padding:6px 12px;border:1px solid #ffffff2e;border-radius:4px;color:#ffffffd0;white-space:nowrap}
.sample{min-width:0;border:1px solid #ffffff26;border-radius:8px;background:#08080ab8;display:flex;flex-direction:column}
.sample header{font:15px Code;color:#ffffff8c;padding:12px 18px;border-bottom:1px solid #ffffff1f}
.sample pre{flex:1;min-height:0;font:17px/1.62 Code;color:#ffffffb8;padding:18px}
.slim{height:${ReadmePicture.HEIGHTS.slim}px;padding:0 48px;display:flex;align-items:center;gap:34px}.slim>img{height:86px}
.text{flex:1;min-width:0}.slim h1{font-size:46px;letter-spacing:-.02em}
.slim p{font-size:23px;color:#ffffffc4;margin-top:8px;white-space:nowrap}`;
  }
}

export class ReadmePictures {
  static async run(opts: { args: string[]; root: string }): Promise<void> {
    const { root } = opts;
    const { values } = parseArgs({
      args: opts.args,
      options: { spec: { type: 'string', default: SPEC_FILE }, only: { type: 'string' } },
    });
    const spec: IReadmeSpec = await Bun.file(resolve(root, values.spec)).json();
    const pictures = ReadmePictures.pick({ spec, only: values.only });
    const logo = await ReadmePictures.dataURL({
      path: resolve(root, spec.logo),
      type: 'image/svg+xml',
    });
    const fonts = await ReadmePictures.fonts();
    const folder = mkdtempSync(join(tmpdir(), 'readme-'));

    mkdirSync(resolve(root, spec.output), { recursive: true });

    try {
      for (const [name, picture] of pictures) {
        const page = join(folder, `${name}.html`);

        writeFileSync(page, ReadmePicture.htmlOf({ spec, picture, logo, fonts }));

        const image = await ReadmePictures.shoot({
          name,
          page,
          height: ReadmePicture.HEIGHTS[picture.layout],
        });
        const kilobytes = Math.ceil(image.size / 1024);

        if (kilobytes > MAX_KILOBYTES) {
          throw new Error(`${name}: ${kilobytes} KB, over ${MAX_KILOBYTES} KB`);
        }

        await Bun.write(resolve(root, spec.output, `${name}.webp`), image);
        console.log(`${join(spec.output, name)}.webp: ${kilobytes} KB`);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  /** The pictures to draw, each with a layout this script has. */
  static pick(opts: { spec: IReadmeSpec; only: string | undefined }): [string, TPicture][] {
    const { spec, only } = opts;
    const names = Object.keys(spec.pictures).join(', ');
    const picked = Object.entries(spec.pictures).filter(([name]) => {
      return only === undefined || name === only;
    });

    if (picked.length === 0) {
      throw new Error(`no picture ${only ?? ''} in the spec - one of: ${names}`);
    }

    for (const [name, picture] of picked) {
      if (!(picture.layout in ReadmePicture.HEIGHTS)) {
        throw new Error(`${name}: layout is large or slim`);
      }
    }

    return picked;
  }

  private static async dataURL(opts: { path: string; type: string }): Promise<string> {
    const bytes = await Bun.file(opts.path).bytes();

    return `data:${opts.type};base64,${bytes.toBase64()}`;
  }

  private static async fonts(): Promise<string> {
    const faces = [
      { family: 'Display', weight: 400, file: 'inter-display-400.woff2' },
      { family: 'Display', weight: 600, file: 'inter-display-600.woff2' },
      { family: 'Code', weight: 400, file: 'jetbrains-mono-latin-400-normal.woff2' },
    ];
    const rules = await Promise.all(
      faces.map(async ({ family, weight, file }) => {
        const url = await ReadmePictures.dataURL({ path: join(FONTS, file), type: 'font/woff2' });

        return `@font-face{font-family:${family};font-weight:${weight};src:url(${url})}`;
      }),
    );

    return rules.join('');
  }

  private static async shoot(opts: { name: string; page: string; height: number }): Promise<Blob> {
    // `url: false` starts a Chrome of its own: it never joins one the person has open.
    await using view = new Bun.WebView({
      width: WIDTH,
      height: opts.height,
      backend: { type: 'chrome', url: false },
    });

    await view.navigate(Bun.pathToFileURL(opts.page).href);
    await view.cdp('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: opts.height,
      deviceScaleFactor: DENSITY,
      mobile: false,
    });
    await view.cdp('Emulation.setDefaultBackgroundColorOverride', {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });

    const problems = await view.evaluate<string[]>(`document.fonts.ready.then(() => [
      ...[...document.fonts].filter((font) => font.status === 'error').map((font) => 'font not loaded: ' + font.family),
      ...[...document.querySelectorAll('[data-fit]')]
        .filter((part) => part.scrollWidth > part.clientWidth || (part.tagName === 'PRE' && part.scrollHeight > part.clientHeight))
        .map((part) => 'does not fit: ' + part.textContent.trim().split('\\n')[0]),
    ])`);

    if (problems.length > 0) {
      throw new Error(`${opts.name}: ${problems.join('; ')}`);
    }

    // Awaited here: the view closes when this returns.
    return await view.screenshot({ format: 'webp', quality: QUALITY });
  }
}

if (import.meta.main) {
  await ReadmePictures.run({ args: Bun.argv.slice(2), root: process.cwd() });
}
