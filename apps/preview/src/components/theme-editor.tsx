'use client'

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useTheme } from '@/providers/theme-provider'
import { cn } from '@/lib/utils'

function hexToOklch(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255

  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  const lr = toLinear(r)
  const lg = toLinear(g)
  const lb = toLinear(b)

  const l_ = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m_ = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s_ = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)

  const okL = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const okA = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const okB = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_

  const C = Math.sqrt(okA * okA + okB * okB)
  const H = C < 0.001 ? 0 : ((Math.atan2(okB, okA) * 180) / Math.PI + 360) % 360

  const round = (n: number, d: number) => parseFloat(n.toFixed(d))
  return `oklch(${round(okL, 3)} ${round(C, 3)} ${round(H, 3)})`
}

// The reverse of hexToOklch, so imported colors show as hex in the editor.
function oklchToHex(value: string): string | null {
  const m = value.trim().match(/^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*\)$/i)
  if (!m) return null
  const L = parseFloat(m[1]) / (m[2] ? 100 : 1)
  const C = parseFloat(m[3])
  const h = (parseFloat(m[4]) * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ]
  const toByte = (c: number) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
    return Math.round(Math.min(1, Math.max(0, v)) * 255)
  }
  return '#' + linear.map((c) => toByte(c).toString(16).padStart(2, '0')).join('')
}

// CSS functions a theme value may use. Notably not url(), which loads files
// from other servers.
const ALLOWED_FUNCTIONS = new Set([
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
  'color-mix',
  'var',
  'calc',
  'min',
  'max',
  'clamp',
  'linear-gradient',
  'radial-gradient',
  'conic-gradient',
  'repeating-linear-gradient',
  'repeating-radial-gradient',
  'repeating-conic-gradient',
])

// Theme values end up in CSS that developers paste into their sites, and can be
// imported from someone else's theme. Only plain values pass: no ";", "{}",
// quotes, comments, "@" rules or url(), which could add CSS beyond the theme
// (e.g. hide parts of the page) or load outside files. Returns why, or null.
function themeValueProblem(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (v.length > 200) return 'Too long'
  const bad = v.match(/[^a-zA-Z0-9\s#.%,()\-+*/]/)
  if (bad) return `"${bad[0]}" isn't allowed`
  if (v.includes('/*') || v.includes('*/')) return "Comments aren't allowed"
  let depth = 0
  for (const ch of v) {
    if (ch === '(') depth++
    else if (ch === ')' && --depth < 0) return 'Unbalanced brackets'
  }
  if (depth !== 0) return 'Unbalanced brackets'
  for (const [, name] of v.matchAll(/([a-zA-Z-]+)\(/g)) {
    if (!ALLOWED_FUNCTIONS.has(name.toLowerCase())) return `${name}() isn't allowed`
  }
  // var() may only point at Privana's own settings, not the host page's.
  for (const [, name] of v.matchAll(/var\(\s*([^\s,)]*)/gi)) {
    if (!/^--privana-[a-z0-9-]+$/.test(name)) return 'var() must use a --privana- setting'
  }
  return null
}

// Colors (Base, Primary…) take a color only.
function colorProblem(value: string): string | null {
  const v = value.trim()
  if (!v) return 'Needs a color'
  return themeValueProblem(v) ?? (isColor(v) ? null : 'Use a color like #1a73e8')
}

interface ThemeColor {
  variable: string
  label: string
  defaultLight: string
  defaultDark: string
}

interface ThemeGroup {
  label: string
  colors: ThemeColor[]
}

const THEME_GROUPS: ThemeGroup[] = [
  {
    label: 'Brand',
    colors: [
      {
        variable: '--primary',
        label: 'Brand color',
        defaultLight: '#fcd34d',
        defaultDark: '#fcd34d',
      },
      {
        variable: '--primary-foreground',
        label: 'Text on brand',
        defaultLight: '#0a0a0a',
        defaultDark: '#0a0a0a',
      },
    ],
  },
  {
    label: 'Text & background',
    colors: [
      {
        variable: '--background',
        label: 'Background',
        defaultLight: '#ffffff',
        defaultDark: '#0d0d0d',
      },
      {
        variable: '--foreground',
        label: 'Text',
        defaultLight: '#0a0a0a',
        defaultDark: '#ffffff',
      },
    ],
  },
  {
    label: 'Tabs & selected items',
    colors: [
      {
        variable: '--secondary',
        label: 'Fill',
        defaultLight: '#ececed',
        defaultDark: '#202020',
      },
      {
        variable: '--secondary-foreground',
        label: 'Text',
        defaultLight: '#171717',
        defaultDark: '#ffffff',
      },
    ],
  },
  {
    label: 'Modal',
    colors: [
      { variable: '--card', label: 'Background', defaultLight: '#ffffff', defaultDark: '#0d0d0d' },
      {
        variable: '--card-foreground',
        label: 'Text',
        defaultLight: '#0a0a0a',
        defaultDark: '#ffffff',
      },
    ],
  },
  {
    label: 'Dropdown menus',
    colors: [
      {
        variable: '--popover',
        label: 'Background',
        defaultLight: '#ffffff',
        defaultDark: '#161616',
      },
      {
        variable: '--popover-foreground',
        label: 'Text',
        defaultLight: '#0a0a0a',
        defaultDark: '#ffffff',
      },
    ],
  },
  {
    label: 'Panels & hints',
    colors: [
      {
        variable: '--muted',
        label: 'Panel',
        defaultLight: '#f3f4f6',
        defaultDark: '#171717',
      },
      {
        variable: '--muted-foreground',
        label: 'Hint text',
        defaultLight: '#737373',
        defaultDark: '#737373',
      },
    ],
  },
  {
    label: 'Menu hover',
    colors: [
      {
        variable: '--accent',
        label: 'Background',
        defaultLight: '#f5f5f5',
        defaultDark: '#202020',
      },
      {
        variable: '--accent-foreground',
        label: 'Text',
        defaultLight: '#171717',
        defaultDark: '#ffffff',
      },
    ],
  },
  {
    label: 'Lines & inputs',
    colors: [
      { variable: '--border', label: 'Lines', defaultLight: '#e5e5e5', defaultDark: '#262626' },
      {
        variable: '--input',
        label: 'Input fill',
        defaultLight: '#ffffff',
        defaultDark: '#0b0b0b',
      },
      {
        variable: '--ring',
        label: 'Focus outline',
        defaultLight: '#a1a1a1',
        defaultDark: '#3d3d3d',
      },
    ],
  },
  {
    label: 'Errors',
    colors: [
      {
        variable: '--destructive',
        label: 'Error color',
        defaultLight: '#dc2626',
        defaultDark: '#ef4444',
      },
    ],
  },
]

type StyleKind = 'color' | 'fill' | 'radius' | 'height' | 'text' | 'shadow' | 'border' | 'toggle'

interface StyleSetting {
  variable: string
  label: string
  kind: StyleKind
  // What the SDK uses when left empty: [light, dark]. Dark falls back to light.
  def: [string, string?]
}

interface StyleGroup {
  label: string
  settings: StyleSetting[]
}

// Plain CSS values. Empty means "use the SDK default".
const STYLE_GROUPS: StyleGroup[] = [
  {
    label: 'Buttons',
    settings: [
      {
        variable: '--privana-button-background',
        label: 'Fill',
        kind: 'fill',
        def: [
          'linear-gradient(var(--privana-primary) 25%, oklch(from var(--privana-primary) calc(l * 0.981) calc(c * 1.118) calc(h - 2.8)))',
        ],
      },
      {
        variable: '--privana-button-shadow',
        label: 'Shadow',
        kind: 'shadow',
        def: [
          '0 1px 3px rgb(0 0 0 / 15%), 0 7px 14px rgb(0 0 0 / 8%), inset 0 -2px 3px oklch(from var(--privana-primary) calc(l * 0.813) calc(c * 0.954) calc(h - 5.3)), inset 0 1px 1px oklch(from var(--privana-primary) calc(l * 1.023) calc(c * 1.216) calc(h + 6.3)), inset 0 8px 14px oklch(from var(--privana-primary) calc(l * 0.981) calc(c * 1.118) calc(h - 2.8))',
        ],
      },
      {
        variable: '--privana-button-shadow-pressed',
        label: 'Shadow when pressed',
        kind: 'shadow',
        def: [
          '0 1px 1px rgb(0 0 0 / 10%), inset 0 2px 4px oklch(from var(--privana-primary) calc(l * 0.813) calc(c * 0.954) calc(h - 5.3)), inset 0 -1px 1px oklch(from var(--privana-primary) calc(l * 1.023) calc(c * 1.216) calc(h + 6.3)), inset 0 8px 14px oklch(from var(--privana-primary) calc(l * 0.94) calc(c * 1.118) calc(h - 2.8) / 40%)',
        ],
      },
      {
        variable: '--privana-button-foreground',
        label: 'Text color',
        kind: 'color',
        def: ['var(--privana-primary-foreground)'],
      },
      { variable: '--privana-button-radius', label: 'Corners', kind: 'radius', def: ['9999px'] },
      { variable: '--privana-button-height', label: 'Height', kind: 'height', def: ['56px'] },
      { variable: '--privana-button-text-size', label: 'Text size', kind: 'text', def: ['16px'] },
      {
        variable: '--privana-button-secondary-background',
        label: 'Secondary fill',
        kind: 'color',
        def: ['#ffffff', '#ffffff14'],
      },
      {
        variable: '--privana-button-secondary-foreground',
        label: 'Secondary text',
        kind: 'color',
        def: ['var(--privana-foreground)'],
      },
      {
        variable: '--privana-button-secondary-border',
        label: 'Secondary border',
        kind: 'border',
        def: ['none'],
      },
      {
        variable: '--privana-button-secondary-shadow',
        label: 'Secondary shadow',
        kind: 'shadow',
        def: [
          '0 1px 3px rgb(0 0 0 / 25%), 0 7px 14px rgb(0 0 0 / 8%), inset 0 -2px 3px rgb(0 0 0 / 15%), inset 0 1px 1px rgb(255 255 255), inset 0 8px 14px rgb(0 0 0 / 5%)',
          '0 1px 3px rgb(0 0 0 / 40%), inset 0 -2px 3px rgb(0 0 0 / 30%), inset 0 1px 1px rgb(255 255 255 / 10%)',
        ],
      },
      {
        variable: '--privana-button-secondary-shadow-pressed',
        label: 'Secondary pressed',
        kind: 'shadow',
        def: [
          '0 1px 1px rgb(0 0 0 / 12%), inset 0 2px 4px rgb(0 0 0 / 20%), inset 0 -1px 1px rgb(255 255 255 / 60%), inset 0 8px 14px rgb(0 0 0 / 6%)',
          '0 1px 1px rgb(0 0 0 / 30%), inset 0 2px 4px rgb(0 0 0 / 40%), inset 0 -1px 1px rgb(255 255 255 / 8%)',
        ],
      },
    ],
  },
  {
    label: 'Inputs',
    settings: [
      { variable: '--privana-field-radius', label: 'Corners', kind: 'radius', def: ['9999px'] },
      { variable: '--privana-field-height', label: 'Height', kind: 'height', def: ['60px'] },
      {
        variable: '--privana-field-focus',
        label: 'Focus border',
        kind: 'color',
        def: ['#a1a1aa', '#ffffff4d'],
      },
    ],
  },
  {
    label: 'Modal & cards',
    settings: [
      {
        variable: '--privana-modal-radius',
        label: 'Modal corners',
        kind: 'radius',
        def: ['24px'],
      },
      {
        variable: '--privana-modal-shadow',
        label: 'Modal shadow',
        kind: 'shadow',
        def: [
          'inset 0 1px 0 0 rgb(255 255 255 / 90%), 0 1px 2px 0 rgb(87 97 117 / 5%), 0 4px 10px 0 rgb(87 97 117 / 8%)',
          'none',
        ],
      },
      { variable: '--privana-panel-radius', label: 'Card corners', kind: 'radius', def: ['16px'] },
    ],
  },
  {
    label: 'Status & wallet',
    settings: [
      {
        variable: '--privana-success',
        label: 'Success color',
        kind: 'color',
        def: ['#178740', '#34d399'],
      },
      {
        variable: '--privana-warning',
        label: 'Warning color',
        kind: 'color',
        def: ['#b45309', '#fbbf24'],
      },
      {
        variable: '--privana-balance-available',
        label: 'Bar: available',
        kind: 'color',
        def: ['var(--privana-primary)'],
      },
      {
        variable: '--privana-balance-in-use',
        label: 'Bar: in use',
        kind: 'color',
        def: ['var(--privana-success)'],
      },
    ],
  },
]

STYLE_GROUPS.push({
  label: 'Footer',
  settings: [
    {
      variable: '--privana-powered-by',
      label: 'Powered by Privana',
      kind: 'toggle',
      def: ['flex'],
    },
  ],
})

const STYLE_SETTINGS: StyleSetting[] = STYLE_GROUPS.flatMap((g) => g.settings)

// Colors Privana's own screens never show (the modal paints over the page
// background, and there are no dropdown menus or cards). Left out of the
// editor, the preview and the export, so every field shown does something.
const UNUSED_COLORS = new Set([
  '--background',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--accent',
  '--accent-foreground',
])
// Colors that are set for you and not shown as a field. Text on the brand
// color follows the brand color automatically (dark or light, whichever reads
// better); the button text, its main use, is edited under Buttons → Text color.
const AUTO_COLORS = new Set(['--primary-foreground'])
const SHOWN_GROUPS: ThemeGroup[] = THEME_GROUPS.map((g) => ({
  ...g,
  label: g.label === 'Text & background' ? 'Text' : g.label,
  colors: g.colors.filter((c) => !UNUSED_COLORS.has(c.variable) && !AUTO_COLORS.has(c.variable)),
})).filter((g) => g.colors.length)

// Colors shows the first groups (Primary, Base) up front; the rest behind "Show all colors".
const MAIN_COLOR_GROUPS = 2
const HIDDEN_COLOR_COUNT =
  SHOWN_GROUPS.slice(MAIN_COLOR_GROUPS).reduce((n, g) => n + g.colors.length, 0) +
  (STYLE_GROUPS.find((g) => g.label === 'Status & wallet')?.settings.length ?? 0)

// What each kind of setting accepts, on top of themeValueProblem.
// A size: a plain number (read as px) or a number with px, rem, em or %.
const LENGTH = /^\d*\.?\d+(px|rem|em|%)?$/
const SIZE_KINDS: StyleKind[] = ['radius', 'height', 'text']

// A plain number in a size setting means px, so "12" becomes "12px".
function normalizeStyle(variable: string, value: string): string {
  const v = value.trim()
  const kind = STYLE_SETTINGS.find((s) => s.variable === variable)?.kind
  return kind && SIZE_KINDS.includes(kind) && /^\d*\.?\d+$/.test(v) && v !== '0' ? `${v}px` : v
}
const COLOR_FUNCTION = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|var)\(/i
function isColor(v: string) {
  return (
    /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ||
    /^[a-z]+$/i.test(v) ||
    COLOR_FUNCTION.test(v)
  )
}

// Checks a value for one setting. Returns why it's not allowed, or null.
function styleProblem(variable: string, value: string): string | null {
  const v = value.trim()
  const general = themeValueProblem(v)
  if (general || !v) return general
  const kind = STYLE_SETTINGS.find((s) => s.variable === variable)?.kind
  if (kind === 'toggle' && v !== 'flex' && v !== 'none') return 'Use flex or none'
  if ((kind === 'radius' || kind === 'height' || kind === 'text') && !LENGTH.test(v)) {
    return 'Use a number, like 12'
  }
  if (kind === 'color' && !isColor(v)) return 'Use a color like #1a73e8'
  if (kind === 'fill' && !isColor(v) && !/gradient\(/i.test(v)) return 'Use a color or gradient'
  return null
}

// ---- Exact values: show real colors instead of var() and color formulas ----

const COLOR_TOKEN = /\b(oklch|oklab|lch|lab|rgba?|hsla?|hwb|color-mix|color)\(/gi
const hexCache = new Map<string, string>()
let pixel: CanvasRenderingContext2D | null = null

// One CSS color (any syntax the browser knows, including oklch(from …)) as a
// hex code, with alpha when it's see-through. Unknown input comes back as is.
function colorToHex(color: string): string {
  const cached = hexCache.get(color)
  if (cached) return cached
  if (typeof document === 'undefined' || !CSS.supports('color', color)) return color
  const probe = document.createElement('span')
  probe.style.color = color
  document.body.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  pixel ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!pixel) return color
  pixel.clearRect(0, 0, 1, 1)
  pixel.fillStyle = resolved
  pixel.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data
  const hex = (n: number) => n.toString(16).padStart(2, '0')
  const out = `#${hex(r)}${hex(g)}${hex(b)}${a < 255 ? hex(a) : ''}`
  hexCache.set(color, out)
  return out
}

// Every color inside a CSS value (a shadow, a gradient…) as a hex code.
function colorsToHex(css: string): string {
  let out = ''
  let i = 0
  COLOR_TOKEN.lastIndex = 0
  for (let m = COLOR_TOKEN.exec(css); m; m = COLOR_TOKEN.exec(css)) {
    let depth = 0
    let end = m.index + m[0].length - 1
    for (; end < css.length; end++) {
      if (css[end] === '(') depth++
      else if (css[end] === ')' && --depth === 0) break
    }
    out += css.slice(i, m.index) + colorToHex(css.slice(m.index, end + 1))
    i = end + 1
    COLOR_TOKEN.lastIndex = i
  }
  return out + css.slice(i)
}

// ---- Simple view: a few visual choices that write the exact values ----

// Brand colors most used on the web, ordered like a color wheel. Blue is by far
// the most common brand color, so it gets three shades.
const BRAND_SWATCHES = [
  { name: 'Privana yellow', hex: '#fcd34d' },
  { name: 'Orange', hex: '#f97316' },
  { name: 'Red', hex: '#dc2626' },
  { name: 'Pink', hex: '#ec4899' },
  { name: 'Purple', hex: '#7c3aed' },
  { name: 'Indigo', hex: '#4f46e5' },
  { name: 'Navy', hex: '#1e40af' },
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Sky blue', hex: '#0ea5e9' },
  { name: 'Teal', hex: '#0d9488' },
  { name: 'Green', hex: '#00a65b' },
  { name: 'Black', hex: '#171717' },
]

// Pick black or white text for a hex background.
function readableText(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#0a0a0a'
  const lin = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  const lum = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5)
  // Whichever of near-black or white reads better on this color.
  const onBlack = (lum + 0.05) / (0.0003 + 0.05)
  const onWhite = 1.05 / (lum + 0.05)
  return onBlack >= onWhite ? '#0a0a0a' : '#ffffff'
}

interface Step {
  id: string
  label: string
  isDefault?: boolean
  radius?: number
  styles: Record<string, string>
}

const CORNER_STEPS: Step[] = [
  {
    id: 'none',
    label: 'Sharp',
    radius: 0,
    styles: {
      '--privana-button-radius': '0px',
      '--privana-field-radius': '0px',
      '--privana-panel-radius': '0px',
      '--privana-modal-radius': '0px',
    },
  },
  {
    id: 'small',
    label: 'Small',
    radius: 0.25,
    styles: {
      '--privana-button-radius': '6px',
      '--privana-field-radius': '6px',
      '--privana-panel-radius': '6px',
      '--privana-modal-radius': '8px',
    },
  },
  {
    id: 'medium',
    label: 'Medium',
    radius: 0.5,
    styles: {
      '--privana-button-radius': '10px',
      '--privana-field-radius': '10px',
      '--privana-panel-radius': '10px',
      '--privana-modal-radius': '16px',
    },
  },
  {
    id: 'large',
    label: 'Large',
    radius: 0.75,
    styles: {
      '--privana-button-radius': '16px',
      '--privana-field-radius': '16px',
      '--privana-panel-radius': '14px',
      '--privana-modal-radius': '20px',
    },
  },
  {
    // The Privana default: pill buttons and fields.
    id: 'full',
    label: 'Pill',
    isDefault: true,
    radius: 0.625,
    styles: {
      '--privana-button-radius': '',
      '--privana-field-radius': '',
      '--privana-panel-radius': '',
      '--privana-modal-radius': '',
    },
  },
]

const SIZE_STEPS: Step[] = [
  {
    id: 'compact',
    label: 'Compact',
    styles: {
      '--privana-button-height': '40px',
      '--privana-field-height': '40px',
      '--privana-button-text-size': '14px',
    },
  },
  {
    id: 'regular',
    label: 'Regular',
    styles: {
      '--privana-button-height': '48px',
      '--privana-field-height': '48px',
      '--privana-button-text-size': '15px',
    },
  },
  {
    // The Privana default.
    id: 'large',
    label: 'Large',
    isDefault: true,
    styles: {
      '--privana-button-height': '',
      '--privana-field-height': '',
      '--privana-button-text-size': '',
    },
  },
]

const BUTTON_STEPS: Step[] = [
  {
    // The Privana default: gloss on every button.
    id: 'glossy',
    label: 'Glossy',
    isDefault: true,
    styles: {
      '--privana-button-background': '',
      '--privana-button-shadow': '',
      '--privana-button-shadow-pressed': '',
      '--privana-button-foreground': '',
      '--privana-button-secondary-background': '',
      '--privana-button-secondary-shadow': '',
      '--privana-button-secondary-shadow-pressed': '',
      '--privana-button-secondary-border': '',
    },
  },
  {
    // Solid fills only: no gloss, no shadow, no border.
    id: 'flat',
    label: 'Flat',
    styles: {
      '--privana-button-background': 'var(--privana-primary)',
      '--privana-button-shadow': 'none',
      '--privana-button-shadow-pressed': 'none',
      '--privana-button-foreground': '',
      '--privana-button-secondary-background': 'var(--privana-secondary)',
      '--privana-button-secondary-shadow': 'none',
      '--privana-button-secondary-shadow-pressed': 'none',
      '--privana-button-secondary-border': '',
    },
  },
  {
    // Every button is a see-through outline: the main one in the brand color,
    // secondary ones in the border color. Text uses the normal text color so a
    // light brand color (like yellow) stays readable.
    id: 'outline',
    label: 'Outline',
    styles: {
      '--privana-button-background': 'transparent',
      '--privana-button-shadow': 'inset 0 0 0 1px var(--privana-primary)',
      '--privana-button-shadow-pressed': 'inset 0 0 0 1px var(--privana-primary)',
      '--privana-button-foreground': 'var(--privana-foreground)',
      '--privana-button-secondary-background': 'transparent',
      '--privana-button-secondary-shadow': 'none',
      '--privana-button-secondary-shadow-pressed': 'none',
      '--privana-button-secondary-border': '1px solid var(--privana-border)',
    },
  },
]

// Which step matches the current values (null = custom).
function activeStep(steps: Step[], styles: Record<string, string>): string | null {
  const match = steps.find((step) =>
    Object.entries(step.styles).every(([k, v]) => (styles[k] ?? '') === v)
  )
  return match?.id ?? null
}

const DEFAULT_RADIUS = 0.625

// Settings whose Privana default is made from the brand color.
const BRAND_BASED = [
  '--privana-button-background',
  '--privana-button-shadow',
  '--privana-button-shadow-pressed',
  '--privana-button-foreground',
  '--privana-balance-available',
]

// Badge corners as typed: a number (px), px or rem. Returns rem, or null.
function parseRadius(text: string): number | null {
  const m = text.trim().match(/^(\d*\.?\d+)(px|rem)?$/)
  if (!m) return null
  const n = parseFloat(m[1])
  return Math.min(m[2] === 'rem' ? n : n / 16, 3)
}
const radiusPx = (rem: number) => `${+(rem * 16).toFixed(2)}px`

function getDefaults(isDark: boolean): Record<string, string> {
  const map: Record<string, string> = {}
  for (const group of THEME_GROUPS) {
    for (const color of group.colors) {
      map[color.variable] = isDark ? color.defaultDark : color.defaultLight
    }
  }
  return map
}

const LIGHT_DEFAULTS = getDefaults(false)
const DARK_DEFAULTS = getDefaults(true)

function same(a?: string, b?: string) {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
}

// The color a mode ends up with: what was set for it, else the default.
// Light and dark are equal partners: neither copies the other behind the scenes.
function resolveColor(
  variable: string,
  dark: boolean,
  light: Record<string, string>,
  darkSet: Record<string, string>
) {
  return dark
    ? darkSet[variable] || DARK_DEFAULTS[variable]
    : light[variable] || LIGHT_DEFAULTS[variable]
}

// A setting with its own dark mode default starts with separate light and dark values.
function hasOwnDarkDefault(def: [string, string?]) {
  return def[1] !== undefined && def[1] !== def[0]
}

// The colors that differ from Privana's defaults in one mode.
function changedColors(
  dark: boolean,
  light: Record<string, string>,
  darkSet: Record<string, string>
) {
  const out: Record<string, string> = {}
  for (const variable of Object.keys(LIGHT_DEFAULTS)) {
    const value = resolveColor(variable, dark, light, darkSet)
    if (!same(value, (dark ? DARK_DEFAULTS : LIGHT_DEFAULTS)[variable])) out[variable] = value
  }
  return out
}

// How readable one color is on another (WCAG contrast ratio), for hex colors.
function contrastRatio(a: string, b: string): number | null {
  const hex = /^#[0-9a-f]{6}$/i
  if (!hex.test(a) || !hex.test(b)) return null
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// ---- Readability check on the live preview ----

let paint: CanvasRenderingContext2D | null = null
// Any CSS color as [r, g, b, alpha 0–1].
function rgba(color: string): [number, number, number, number] {
  paint ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!paint) return [0, 0, 0, 0]
  paint.clearRect(0, 0, 1, 1)
  paint.fillStyle = '#0000'
  paint.fillStyle = color
  paint.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data
  return [r, g, b, a / 255]
}
const over = (top: number[], under: number[]) =>
  [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])) as [number, number, number]
const toHex = (c: number[]) =>
  '#' +
  c
    .slice(0, 3)
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')

// The colors an element's text sits on: its own background or the nearest
// one behind it, see-through layers mixed in. Gradients give each stop.
function backdrops(el: HTMLElement): number[][] {
  const layers: string[][] = []
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const cs = getComputedStyle(node)
    const stops = cs.backgroundImage.match(
      /(rgba?|oklch|oklab|lab|lch|hsla?|color)\([^()]*(\([^()]*\)[^()]*)*\)|#[0-9a-f]{3,8}\b/gi
    )
    if (stops?.length) {
      layers.push(stops)
      break
    }
    const bg = rgba(cs.backgroundColor)
    if (bg[3] > 0) layers.push([cs.backgroundColor])
    if (bg[3] >= 1) break
  }
  let results: number[][] = [[255, 255, 255, 1]]
  for (const layer of layers.reverse())
    results = results.flatMap((under) => layer.map((c) => [...over(rgba(c), under), 1]))
  return results
}

// Text in the preview that is hard to read: under 4.5:1 against its
// background, or 3:1 for large text (WCAG AA).
function lowContrastText(root: ParentNode) {
  const found: { text: string; ratio: number; button: 'primary' | 'secondary' | null }[] = []
  for (const el of root.querySelectorAll<HTMLElement>('[data-privana] *')) {
    if (el.offsetParent === null) continue
    const ownText = [...el.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join('')
      .trim()
    if (!ownText) continue
    const cs = getComputedStyle(el)
    const fg = rgba(cs.color)
    const ratio = Math.min(
      ...backdrops(el).map((bg) => contrastRatio(toHex(over(fg, bg)), toHex(bg)) ?? 21)
    )
    const size = parseFloat(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight) >= 700)
    if (ratio >= (large ? 3 : 4.5)) continue
    const btn = el.closest('button')
    found.push({
      text: (btn?.textContent ?? ownText).trim().slice(0, 30),
      ratio,
      button: btn?.classList.contains('button-primary')
        ? 'primary'
        : btn?.classList.contains('button-secondary')
          ? 'secondary'
          : null,
    })
  }
  return found
}

function without(map: Record<string, string>, ...keys: string[]) {
  const next = { ...map }
  for (const k of keys) delete next[k]
  return next
}

// Only values that pass the checks (and aren't empty).
function validColors(map: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(map).filter(([k, v]) => v && !colorProblem(v) && !UNUSED_COLORS.has(k))
  )
}
function validStyles(map: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(map)
      .filter(([k, v]) => v && !styleProblem(k, v))
      .map(([k, v]) => [k, normalizeStyle(k, v)])
  )
}

// ---- Color picker (our own, so it opens with a hex field) ----

function hexToHsv(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h = (h * 60 + 360) % 360
  }
  return [h, max ? d / max : 0, max]
}

function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    const c = v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${f(5)}${f(3)}${f(1)}`
}

// Drag inside an element and get the pointer position as 0..1 fractions.
function useDrag(onMove: (x: number, y: number) => void) {
  return {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      const el = e.currentTarget
      el.setPointerCapture(e.pointerId)
      const move = (ev: { clientX: number; clientY: number }) => {
        const r = el.getBoundingClientRect()
        onMove(
          Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
          Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))
        )
      }
      move(e)
      const up = () => {
        el.removeEventListener('pointermove', move)
        el.removeEventListener('pointerup', up)
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', up)
    },
  }
}

const PICKER_W = 232
const PICKER_H = 236

function ColorPopover({
  value,
  onChange,
  isDark,
  className,
  children,
}: {
  value: string
  onChange: (hex: string) => void
  isDark: boolean
  className?: string
  children: React.ReactNode
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [hsv, setHsv] = useState<[number, number, number]>(() => hexToHsv(value) ?? [0, 0, 0])
  const [hexText, setHexText] = useState('')

  const open = () => {
    const r = triggerRef.current!.getBoundingClientRect()
    const below = r.bottom + 6
    setPos({
      top: Math.min(
        Math.max(8, below + PICKER_H > window.innerHeight - 8 ? r.top - 6 - PICKER_H : below),
        window.innerHeight - PICKER_H - 8
      ),
      left: Math.min(Math.max(8, r.left), window.innerWidth - PICKER_W - 8),
    })
    setHsv(hexToHsv(value) ?? [0, 0, 0])
    setHexText((hexToHsv(value) ? value.replace('#', '') : '').toUpperCase())
  }

  // Close on outside click, Escape, or when the sidebar scrolls.
  useEffect(() => {
    if (!pos) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!panelRef.current?.contains(t) && !triggerRef.current?.contains(t)) setPos(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPos(null)
    const onScroll = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) setPos(null)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [pos])

  const commit = (next: [number, number, number]) => {
    setHsv(next)
    const hex = hsvToHex(...next)
    setHexText(hex.slice(1).toUpperCase())
    onChange(hex)
  }

  const area = useDrag((x, y) => commit([hsv[0], x, 1 - y]))
  const hue = useDrag((x) => commit([Math.min(359.9, x * 360), hsv[1], hsv[2]]))

  const canEyedrop = typeof window !== 'undefined' && 'EyeDropper' in window
  const eyedrop = async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await new (window as any).EyeDropper().open()
      const next = hexToHsv(result.sRGBHex)
      if (next) commit(next)
    } catch {
      // Cancelled.
    }
  }

  const current = hsvToHex(...hsv)
  const thumb =
    'pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.25),0_1px_3px_rgb(0_0_0/0.3)]'

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (pos ? setPos(null) : open())}
        className={className}
      >
        {children}
      </button>
      {pos && (
        <div
          ref={panelRef}
          className={cn(
            'fixed z-50 space-y-3 rounded-xl border p-3 shadow-[0_12px_40px_rgb(0_0_0/0.18)]',
            isDark ? 'border-neutral-700 bg-neutral-800' : 'border-neutral-200 bg-white'
          )}
          style={{ top: pos.top, left: pos.left, width: PICKER_W }}
        >
          <div
            {...area}
            className="relative h-32 cursor-crosshair touch-none rounded-md"
            style={{
              background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv[0]} 100% 50%))`,
            }}
          >
            <div
              className={thumb}
              style={{
                left: `${hsv[1] * 100}%`,
                top: `${(1 - hsv[2]) * 100}%`,
                background: current,
              }}
            />
          </div>
          <div
            {...hue}
            className="relative h-3 cursor-pointer touch-none rounded-full"
            style={{
              background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
            }}
          >
            <div
              className={cn(thumb, 'top-1/2')}
              style={{ left: `${(hsv[0] / 360) * 100}%`, background: `hsl(${hsv[0]} 100% 50%)` }}
            />
          </div>
          <div className="flex items-center gap-2">
            {canEyedrop && (
              <button
                type="button"
                onClick={eyedrop}
                title="Pick from screen"
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-md transition-colors',
                  isDark
                    ? 'text-neutral-400 hover:bg-neutral-700 hover:text-neutral-100'
                    : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900'
                )}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m2 22 1-1h3l9-9" />
                  <path d="M3 21v-3l9-9" />
                  <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
                </svg>
              </button>
            )}
            <label
              className={cn(
                'flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border px-2',
                isDark
                  ? 'border-neutral-700 bg-neutral-900 focus-within:border-neutral-500'
                  : 'border-neutral-200 bg-neutral-50 focus-within:border-neutral-400'
              )}
            >
              <span
                className={cn(
                  'size-4 shrink-0 rounded-[3px] border',
                  isDark ? 'border-neutral-600' : 'border-neutral-300'
                )}
                style={{ background: current }}
              />
              <span className={cn('text-[11px]', isDark ? 'text-neutral-500' : 'text-neutral-400')}>
                #
              </span>
              <input
                autoFocus
                value={hexText}
                maxLength={7}
                spellCheck={false}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const text = e.target.value.replace('#', '').toUpperCase()
                  setHexText(text)
                  const next = hexToHsv(text)
                  if (next) {
                    setHsv(next)
                    onChange(`#${text.toLowerCase()}`)
                  }
                }}
                onKeyDown={(e) => e.key === 'Enter' && setPos(null)}
                className={cn(
                  'min-w-0 flex-1 bg-transparent font-mono text-[11px] uppercase outline-none',
                  isDark ? 'text-neutral-100' : 'text-neutral-900'
                )}
              />
              <span className={cn('text-[10px]', isDark ? 'text-neutral-500' : 'text-neutral-400')}>
                HEX
              </span>
            </label>
          </div>
        </div>
      )}
    </>
  )
}

// ---- Keyboard steps in value fields ----

// A hex color made lighter (up) or darker (down) by `amount` percent.
function stepHex(hex: string, amount: number): string | null {
  const m = hex.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (!m) return null
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  if (h < 0) h += 6
  const l = Math.min(1, Math.max(0, (max + min) / 2 + amount / 100))
  const sat = d ? d / (1 - Math.abs(max + min - 1)) : 0
  const c = (1 - Math.abs(2 * l - 1)) * sat
  const x = c * (1 - Math.abs((h % 2) - 1))
  const [r1, g1, b1] =
    h < 1
      ? [c, x, 0]
      : h < 2
        ? [x, c, 0]
        : h < 3
          ? [0, c, x]
          : h < 4
            ? [0, x, c]
            : h < 5
              ? [x, 0, c]
              : [c, 0, x]
  const to = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v + l - c / 2)) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${to(r1)}${to(g1)}${to(b1)}`
}

// The number at (or next to) the cursor stepped up or down, keeping its unit.
// Returns the new text and where the cursor goes, or null if there's none.
function stepNumberAt(text: string, caret: number, up: boolean, big: boolean) {
  const re = /-?\d*\.?\d+(px|rem|em|%)?/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index
    const end = start + m[0].length
    if (caret < start || caret > end) continue
    const unit = m[1] ?? ''
    const step = (unit === 'rem' || unit === 'em' ? 0.125 : 1) * (big ? 10 : 1)
    const num = parseFloat(m[0])
    const next = +(num + (up ? step : -step)).toFixed(3)
    // A whole-field size can't go below 0; numbers inside shadows can.
    const out = `${text.trim() === m[0] ? Math.max(0, next) : next}${unit}`
    return { text: text.slice(0, start) + out + text.slice(end), caret: start + out.length }
  }
  return null
}

// How far arrow keys and icon dragging go, in px. Typing can go further.
const RANGES: Record<string, [number, number]> = {
  '--privana-button-height': [24, 96],
  '--privana-button-text-size': [10, 32],
  '--privana-field-height': [24, 96],
}

// Settings that change whether text fits in the buttons.
const SPILL_SETTINGS = ['--privana-button-height', '--privana-button-text-size']

// A field that holds just one number (like 56px), ready to step.
function numberValue(text: string) {
  const m = text.trim().match(/^(\d*\.?\d+)(px|rem|em|%)?$/)
  if (!m) return null
  const unit = m[2] ?? ''
  return { num: parseFloat(m[1]), unit, step: unit === 'rem' || unit === 'em' ? 0.125 : 1 }
}

// CSS keywords that ↑/↓ cycle through when the cursor is on one.
const KEYWORD_GROUPS: Partial<Record<StyleKind, string[][]>> = {
  border: [
    ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'],
    ['thin', 'medium', 'thick'],
  ],
  fill: [
    ['linear-gradient', 'radial-gradient', 'conic-gradient'],
    ['top', 'right', 'bottom', 'left'],
    ['circle', 'ellipse'],
  ],
}

// The keyword under the cursor changed: the next/previous one in its group,
// or for shadows, `inset` switched on or off for the layer at the cursor.
function stepKeywordAt(text: string, caret: number, up: boolean, kind?: StyleKind) {
  if (!kind) return null
  const re = /[a-z][a-z-]*/gi
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index
    const end = start + m[0].length
    if (caret < start || caret > end) continue
    const word = m[0].toLowerCase()
    // A unit after a number: px and rem switch into each other (16px = 1rem).
    if (/[\d.]/.test(text[start - 1] ?? '')) {
      // Only with the cursor inside the unit; at its end ↑/↓ steps the number.
      if ((word !== 'px' && word !== 'rem') || caret === start || caret === end) return null
      const num = text.slice(0, start).match(/-?\d*\.?\d+$/)
      if (!num) return null
      const n = parseFloat(num[0])
      const out = word === 'px' ? `${+(n / 16).toFixed(4)}rem` : `${+(n * 16).toFixed(2)}px`
      const from = start - num[0].length
      return { text: text.slice(0, from) + out + text.slice(end), caret: from + out.length }
    }
    // Part of a hex color: not a keyword.
    if (text[start - 1] === '#') return null
    if (kind === 'shadow' && word === 'inset') {
      const cut = text.slice(end).startsWith(' ') ? end + 1 : end
      return { text: text.slice(0, start) + text.slice(cut), caret: start }
    }
    const group = KEYWORD_GROUPS[kind]?.find((g) => g.includes(word))
    if (!group) {
      // A color name (like red): becomes hex, lighter or darker.
      const hex = colorToHex(word)
      const stepped = hex.startsWith('#') && hex.length === 7 ? stepHex(hex, up ? 2 : -2) : null
      if (!stepped) return null
      return { text: text.slice(0, start) + stepped + text.slice(end), caret: start + 7 }
    }
    const next = group[(group.indexOf(word) + (up ? 1 : -1) + group.length) % group.length]
    let rest = text.slice(end)
    // Only linear gradients take a "to top"-style direction.
    if (next !== 'linear-gradient' && next.endsWith('-gradient'))
      rest = rest.replace(/^\(\s*to\s+[a-z ]+,\s*/i, '(')
    return { text: text.slice(0, start) + next + rest, caret: start + next.length }
  }
  // Shadows: at the start of a layer, add `inset`.
  if (kind === 'shadow') {
    const before = text.slice(0, caret)
    if (/(^|,)\s*$/.test(before) && !/^\s*inset\b/.test(text.slice(caret))) {
      const at = caret + (text.slice(caret).match(/^\s*/)?.[0].length ?? 0)
      return { text: `${text.slice(0, at)}inset ${text.slice(at)}`, caret: at + 5 }
    }
  }
  return null
}

// A stepped number kept inside a range (for px or plain numbers only).
function clampTo(num: number, unit: string, range?: [number, number]) {
  if (!range || (unit && unit !== 'px')) return Math.max(0, num)
  return Math.min(range[1], Math.max(range[0], num))
}

interface FieldProps {
  value: string
  placeholder?: string
  onChange: (value: string) => void
  onFocus?: () => void
  preview: React.ReactNode
  pickColor?: string
  problem?: string | null
  // Arrow keys and icon dragging stop at these (px), typing doesn't.
  range?: [number, number]
  // What ↑ puts in when the value has no number to step (like none).
  arrowStart?: string
  // The kind of CSS value, for cycling its keywords with ↑/↓.
  cssKind?: StyleKind
  // A size: a plain number typed in gets px added.
  sizeUnit?: boolean
  trailing?: React.ReactNode
  // Greyed out and not editable: the other mode than the preview shows.
  // Clicking it switches the preview (onActivate) instead.
  inactive?: boolean
  onActivate?: () => void
}

// One value box: a small preview chip (opens the color picker for colors) and the text.
function ValueField({
  isDark,
  compact,
  ariaLabel,
  className,
  value,
  placeholder,
  onChange,
  onFocus,
  preview,
  pickColor,
  problem,
  trailing,
  inactive,
  onActivate,
  range,
  arrowStart,
  cssKind,
  sizeUnit,
}: FieldProps & { isDark: boolean; compact?: boolean; ariaLabel: string; className?: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  // The default shown as editable text after clicking into an empty field.
  // It only becomes a change once something is typed.
  const [draft, setDraft] = useState<string | null>(null)
  // The value when the field was clicked into, for Esc.
  const startValue = useRef<string | null>(null)
  // Where an icon drag started.
  const drag = useRef<{ x: number; num: number; step: number; unit: string } | null>(null)
  const [focused, setFocused] = useState(false)
  const shown = draft ?? (value || placeholder || '')
  const arrowsWork = !!(stepHex(shown.trim(), 1) || /\d/.test(shown))

  return (
    <div
      onFocus={inactive ? undefined : onFocus}
      onPointerDown={
        inactive
          ? () => {
              // Switch the preview, then put the cursor in this box right away.
              onActivate?.()
              setTimeout(() => inputRef.current?.focus(), 50)
            }
          : onFocus
      }
      title={inactive ? 'Switch the preview to this mode to edit' : undefined}
      className={cn(
        'relative flex h-7 min-w-0 items-center rounded-md border transition-[colors,opacity]',
        inactive && 'cursor-pointer opacity-40 hover:opacity-70',
        compact ? 'gap-1 px-1' : 'gap-1.5 px-1.5',
        problem
          ? 'border-red-500! focus-within:border-red-500!'
          : isDark
            ? 'border-neutral-800 bg-neutral-800/60 focus-within:border-neutral-500 hover:border-neutral-700'
            : 'border-neutral-200 bg-white focus-within:border-neutral-400 hover:border-neutral-300',
        className
      )}
    >
      {pickColor !== undefined && !inactive ? (
        <ColorPopover
          value={pickColor}
          onChange={onChange}
          isDark={isDark}
          className="flex size-4 shrink-0 cursor-pointer items-center justify-center"
        >
          {preview}
        </ColorPopover>
      ) : (
        <div
          // A field holding one number: drag the icon left/right to change it.
          onPointerDown={(e) => {
            const m = numberValue(draft ?? (value || placeholder || ''))
            if (inactive || !m) return
            e.preventDefault()
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { x: e.clientX, ...m, unit: m.unit || (sizeUnit ? 'px' : '') }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            const steps = Math.round((e.clientX - d.x) / 3)
            const next = clampTo(+(d.num + steps * d.step).toFixed(3), d.unit, range)
            setDraft(null)
            onChange(`${next}${d.unit}`)
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          title={
            !inactive && numberValue(draft ?? (value || placeholder || ''))
              ? 'Drag left or right to change'
              : undefined
          }
          className={cn(
            'flex size-4 shrink-0 touch-none items-center justify-center',
            !inactive && numberValue(draft ?? (value || placeholder || '')) && 'cursor-ew-resize'
          )}
        >
          {preview}
        </div>
      )}
      <input
        ref={inputRef}
        type="text"
        value={draft ?? value}
        placeholder={placeholder}
        title={
          inactive
            ? undefined
            : `${value || placeholder}${arrowsWork ? '\n↑ ↓ to change (Shift: bigger steps)' : ''}`
        }
        aria-label={ariaLabel}
        disabled={inactive}
        spellCheck={false}
        autoComplete="off"
        // Clicking into an empty field puts the default in, ready to edit.
        onFocus={(e) => {
          startValue.current = value
          setFocused(true)
          if (value || !placeholder) return
          setDraft(placeholder)
          const input = e.currentTarget
          requestAnimationFrame(() => input.select())
        }}
        onBlur={() => {
          setDraft(null)
          setFocused(false)
          // CSS sizes need a unit: 16 becomes 16px (0 stays 0).
          if (sizeUnit && /^\d*\.?\d+$/.test(value.trim()) && parseFloat(value) !== 0)
            onChange(`${value.trim()}px`)
        }}
        // Keys: ↑/↓ steps the number at the cursor (Shift: by 10) or makes a
        // color lighter or darker; Enter is done; Esc undoes this edit.
        onKeyDown={(e) => {
          const input = e.currentTarget
          if (e.key === 'Enter') return input.blur()
          if (e.key === 'Escape') {
            if (startValue.current !== null) onChange(startValue.current)
            return input.blur()
          }
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          let text = draft ?? (value || placeholder || '')
          const up = e.key === 'ArrowUp'
          // A color name (like red) steps as its hex value.
          const named = /^[a-z]+$/i.test(text.trim()) ? colorToHex(text.trim()) : ''
          if (named.startsWith('#') && named.length === 7) text = named
          // The cursor on a CSS keyword (like inset or dashed): cycle it.
          const keyword = stepKeywordAt(text, input.selectionStart ?? 0, up, cssKind)
          if (keyword) {
            e.preventDefault()
            setDraft(null)
            onChange(keyword.text)
            requestAnimationFrame(() => input.setSelectionRange(keyword.caret, keyword.caret))
            return
          }
          // Nothing to step (like none or transparent): ↑ starts from a
          // value that has one.
          if (!stepHex(text.trim(), 1) && !/\d/.test(text)) {
            if (!up || !arrowStart) return
            e.preventDefault()
            setDraft(null)
            onChange(arrowStart)
            return
          }
          const color = stepHex(text.trim(), (up ? 1 : -1) * (e.shiftKey ? 10 : 2))
          const stepped = color
            ? { text: color, caret: color.length }
            : stepNumberAt(text, input.selectionStart ?? text.length, up, e.shiftKey)
          if (!stepped) return
          // A border stepped down to 0 width is no border.
          if (/^0(px)?\s+solid\b/.test(stepped.text.trim())) {
            stepped.text = 'none'
            stepped.caret = 4
          }
          const single = numberValue(stepped.text)
          if (single && sizeUnit && !single.unit) {
            single.unit = 'px'
            stepped.text = `${single.num}px`
            stepped.caret = stepped.text.length
          }
          if (single && range) {
            const n = clampTo(single.num, single.unit, range)
            stepped.text = `${n}${single.unit}`
            stepped.caret = stepped.text.length
          }
          e.preventDefault()
          setDraft(null)
          onChange(stepped.text)
          requestAnimationFrame(() => input.setSelectionRange(stepped.caret, stepped.caret))
        }}
        onChange={(e) => {
          setDraft(null)
          const typed = e.target.value
          // A color typed without # (like fcd34d) gets it added.
          const bareHex = pickColor !== undefined && /^[0-9a-f]{3,8}$/i.test(typed.trim())
          onChange(bareHex ? `#${typed.trim()}` : typed)
        }}
        className={cn(
          'min-w-0 flex-1 bg-transparent font-mono outline-none',
          inactive && 'pointer-events-none',
          compact ? 'text-[10px]' : 'text-[11px]',
          isDark ? 'text-neutral-50' : 'text-neutral-950',
          // The default shows when empty. While typing it's greyed, so
          // deleting a value visibly empties the field.
          isDark
            ? 'placeholder:text-neutral-50 focus:placeholder:text-neutral-600'
            : 'placeholder:text-neutral-950 focus:placeholder:text-neutral-400'
        )}
      />
      {/* Light/dark pairs are too narrow for it; there it's in the tooltip. */}
      {focused && arrowsWork && !compact && (
        <span
          aria-hidden
          title="Use ↑ ↓ to change (Shift: bigger steps)"
          className={cn(
            'shrink-0 text-[9px] leading-none select-none',
            isDark ? 'text-neutral-500' : 'text-neutral-400'
          )}
        >
          ↑↓
        </span>
      )}
      {trailing}
    </div>
  )
}

// A setting row: label, a reset button once changed, then one value box, or
// two (light and dark) when the setting differs between the modes.
function FieldRow({
  label,
  isDark,
  isDefault,
  onReset,
  dark,
  joined,
  problem,
  warning,
  ...field
}: FieldProps & {
  label: string
  isDark: boolean
  isDefault: boolean
  onReset?: () => void
  dark?: FieldProps
  // Light and dark drawn as one joined box: the row uses one value for both.
  joined?: boolean
  // A layout issue in the preview (the value still applies).
  warning?: string | null
}) {
  const problems = [...new Set([problem, dark?.problem].filter(Boolean))]
  return (
    <div className="relative">
      <div className="relative flex min-w-0 items-center justify-between gap-1">
        <span
          title={label}
          className={cn(
            'min-w-0 flex-1 truncate text-[11px]',
            isDark ? 'text-neutral-400' : 'text-neutral-500'
          )}
        >
          {label}
        </span>
        {dark ? (
          <div className={cn('flex w-[152px] shrink-0', joined ? 'gap-0' : 'gap-1')}>
            <ValueField
              {...field}
              problem={problem}
              isDark={isDark}
              compact
              ariaLabel={`${label}, light mode`}
              className={cn('flex-1', joined && 'rounded-r-none')}
            />
            <ValueField
              {...dark}
              isDark={isDark}
              compact
              ariaLabel={`${label}, dark mode`}
              className={cn('flex-1', joined && '-ml-px rounded-l-none')}
            />
          </div>
        ) : (
          <ValueField
            {...field}
            problem={problem}
            isDark={isDark}
            ariaLabel={label}
            className="w-[152px] shrink-0"
          />
        )}
        {/* Reset sits in the panel's right margin, so nothing moves. */}
        {!isDefault && onReset && (
          <div className="absolute top-1/2 -right-[15px] -translate-y-1/2">
            <IconButton isDark={isDark} small label={`Reset ${label} to default`} onClick={onReset}>
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </IconButton>
          </div>
        )}
      </div>
      {problems.map((text, i) => (
        <p key={i} className="mt-1 text-right text-[10px] text-red-500">
          {text}. Not used or exported.
        </p>
      ))}
      {warning && <p className="mt-1 text-right text-[10px] text-amber-500">{warning}</p>}
    </div>
  )
}

// A small icon-only button (reset, dark mode color).
function IconButton({
  isDark,
  label,
  onClick,
  small,
  children,
}: {
  isDark: boolean
  label: string
  small?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        'flex shrink-0 items-center justify-center rounded transition-colors',
        small ? 'size-3.5' : 'size-5',
        'focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:outline-none',
        isDark
          ? 'text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200'
          : 'text-neutral-400 hover:bg-neutral-200 hover:text-neutral-800'
      )}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-3"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        {children}
      </svg>
    </button>
  )
}

// Small sun and moon for the light and dark mode labels.
function ModeIcon({ mode }: { mode: 'light' | 'dark' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-3 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {mode === 'dark' ? (
        <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
      ) : (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </>
      )}
    </svg>
  )
}

// The little chip inside a row, showing the value the SDK is using right now.
function Preview({ kind, value, isDark }: { kind: StyleKind; value: string; isDark: boolean }) {
  const line = isDark ? 'border-neutral-400' : 'border-neutral-500'
  if (kind === 'radius') {
    return (
      <div
        className={cn('size-3 border-t-[1.5px] border-l-[1.5px]', line)}
        style={{ borderTopLeftRadius: value ? `min(${value}, 12px)` : 0 }}
      />
    )
  }
  if (kind === 'height' || kind === 'text') {
    return (
      <span
        className={cn(
          'text-[10px] font-semibold',
          isDark ? 'text-neutral-400' : 'text-neutral-500'
        )}
      >
        {kind === 'height' ? 'H' : 'T'}
      </span>
    )
  }
  if (kind === 'border') {
    return (
      <div
        className={cn('size-3 rounded-[3px]', isDark ? 'bg-neutral-700' : 'bg-white')}
        style={{
          border:
            value && value !== 'none'
              ? value
              : `1px dashed ${isDark ? 'rgb(255 255 255 / 25%)' : 'rgb(0 0 0 / 20%)'}`,
        }}
      />
    )
  }
  if (kind === 'shadow') {
    return (
      <div
        className={cn('size-3 rounded-[3px]', isDark ? 'bg-neutral-700' : 'bg-white')}
        style={{ boxShadow: value || 'none' }}
      />
    )
  }
  return (
    <div
      className={cn(
        'size-4 rounded-[3px] border',
        isDark ? 'border-neutral-600' : 'border-neutral-300'
      )}
      style={{
        // Checkerboard underneath so see-through colors read as see-through.
        background: value
          ? `${value.includes('gradient(') ? value : `linear-gradient(${value}, ${value})`}, repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 6px 6px`
          : undefined,
      }}
    />
  )
}

export function ThemeEditor() {
  const { theme: currentMode, setTheme } = useTheme()
  const isDark = currentMode === 'dark'

  // Whether the theme is kept in this browser (shown under the title).
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unavailable'>('saved')
  const firstSave = useRef(true)

  // Whether a button's text spills outside the button in the preview.
  const [textSpills, setTextSpills] = useState(false)
  // Text in the preview that is hard to read, rechecked after every change.
  const [lowContrast, setLowContrast] = useState<ReturnType<typeof lowContrastText>>([])
  useEffect(() => {
    const check = () => {
      setTextSpills(
        [...document.querySelectorAll<HTMLElement>('[data-privana] button')].some(
          (b) =>
            b.offsetParent !== null &&
            (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)
        )
      )
      const next = lowContrastText(document)
      setLowContrast((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    const t = setTimeout(check, 150)
    window.addEventListener('resize', check)
    return () => {
      clearTimeout(t)
      window.removeEventListener('resize', check)
    }
  })
  const spillWarning = textSpills ? "Text doesn't fit the buttons at this size" : null

  // Colors that were changed. Light ones also apply to dark mode when Privana
  // uses the same color in both; dark ones are set for dark mode only.
  const [lightColors, setLightColors] = useState<Record<string, string>>({})
  const [darkColors, setDarkColors] = useState<Record<string, string>>({})
  // Dark mode values for the other settings (only colors offer one).
  const [stylesDark, setStylesDark] = useState<Record<string, string>>({})

  // Whether a row uses one value for both modes or separate ones. Unset rows
  // follow their values (colors) or Privana's defaults (other settings).
  const [rowModes, setRowModes] = useState<Record<string, 'same' | 'split'>>({})
  const [radius, setRadius] = useState(0.625)
  // What's typed in the badge corners field, until it matches the value again.
  const [radiusDraft, setRadiusDraft] = useState<string | null>(null)
  if (
    radiusDraft !== null &&
    parseRadius(radiusDraft) !== radius &&
    parseRadius(radiusDraft) !== null
  ) {
    setRadiusDraft(null)
  }
  const [styles, setStyles] = useState<Record<string, string>>({})

  // A short message under the header after Export, Import or Reset.
  const [status, setStatus] = useState<{
    tone: 'success' | 'info' | 'error'
    text: string
    undo?: () => void
  } | null>(null)
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const importBox = useRef<HTMLTextAreaElement>(null)
  // The paste box starts small and grows with its content.
  useEffect(() => {
    const box = importBox.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight + 2}px`
  }, [importText, importOpen])
  const [importResult, setImportResult] = useState<{
    message: string
    ok: boolean
    skipped: string[]
  } | null>(null)
  const [view, setView] = useState<'simple' | 'exact'>('simple')
  const [effective, setEffective] = useState<Record<string, string>>({})
  // Don't save until the saved settings are loaded, or the starting values overwrite them.
  const [loaded, setLoaded] = useState(false)

  // The setting changed last, and the hard-to-read text there was before it.
  // A contrast warning shows only on that setting, for text it made hard to read.
  const [lastChange, setLastChange] = useState<{ key: string; before: string[] } | null>(null)
  const lowContrastNow = useRef(lowContrast)
  lowContrastNow.current = lowContrast
  const lastValues = useRef<Record<string, string> | null>(null)
  useEffect(() => {
    // Loading the saved theme isn't a change.
    if (!loaded) return
    const now: Record<string, string> = {}
    for (const [prefix, map] of [
      ['light', lightColors],
      ['dark', darkColors],
      ['light', styles],
      ['dark', stylesDark],
    ] as const)
      for (const [k, v] of Object.entries(map)) now[`${prefix} ${k}`] = v
    const prev = lastValues.current
    lastValues.current = now
    if (!prev) return
    const keys = [...new Set([...Object.keys(prev), ...Object.keys(now)])]
      .filter((k) => (prev[k] ?? '') !== (now[k] ?? ''))
      .map((k) => k.split(' ')[1])
    if (!keys.length) return
    const key = keys.includes('--primary') ? '--primary' : keys[0]
    // Further edits to the same setting keep what was there before the first.
    setLastChange((last) =>
      last?.key === key ? last : { key, before: lowContrastNow.current.map((i) => i.text) }
    )
  }, [loaded, lightColors, darkColors, styles, stylesDark])
  const contrastWarning = (key: string) => {
    if (lastChange?.key !== key) return null
    const caused = [
      ...new Map(
        lowContrast.filter((i) => !lastChange.before.includes(i.text)).map((i) => [i.text, i])
      ).values(),
    ].sort((a, b) => a.ratio - b.ratio)
    if (!caused.length) return null
    const list = caused
      .slice(0, 2)
      .map((i) => `"${i.text}" (${i.ratio.toFixed(1)}:1)`)
      .join(', ')
    const more = caused.length > 2 ? ` and ${caused.length - 2} more` : ''
    return `Makes text hard to read: ${list}${more}`
  }
  // Every group starts open. Colors shows only Primary and Base until "Show all colors".
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(
    () => new Set(['Colors', ...STYLE_GROUPS.map((g) => g.label), 'Badges & chips'])
  )
  const [showAllColors, setShowAllColors] = useState(false)

  useEffect(() => {
    const savedMode = localStorage.getItem('theme-editor-mode')
    if (savedMode && savedMode !== currentMode) {
      setTheme(savedMode as 'dark' | 'light')
    }
    const saved = localStorage.getItem('theme-editor-v3')
    if (saved) {
      const t = JSON.parse(saved)
      setLightColors(t.light ?? {})
      setDarkColors(t.dark ?? {})
      setStyles(t.styles ?? {})
      setStylesDark(t.stylesDark ?? {})
      setRowModes(t.rows ?? {})
      if (!t.rows) {
        // Saved before light and dark were separate: dark used to copy light
        // for colors Privana keeps the same in both modes.
        const dark = { ...(t.dark ?? {}) }
        for (const [k, v] of Object.entries((t.light ?? {}) as Record<string, string>)) {
          if (same(LIGHT_DEFAULTS[k], DARK_DEFAULTS[k]) && dark[k] === undefined) dark[k] = v
        }
        setDarkColors(dark)
      }
      setRadius(t.radius ?? DEFAULT_RADIUS)
    } else {
      // Settings saved by the older editor: colors for one mode only.
      const oldColors = localStorage.getItem('theme-editor-v2-colors')
      if (oldColors) {
        const wasDark = savedMode === 'dark'
        const defaults = wasDark ? DARK_DEFAULTS : LIGHT_DEFAULTS
        const changed = Object.fromEntries(
          Object.entries(JSON.parse(oldColors) as Record<string, string>).filter(
            ([k, v]) => !same(v, defaults[k])
          )
        )
        if (wasDark) setDarkColors(changed)
        else setLightColors(changed)
      }
      const oldRadius = localStorage.getItem('theme-editor-v2-radius')
      if (oldRadius) setRadius(parseFloat(oldRadius))
      const oldStyles = localStorage.getItem('theme-editor-v2-styles')
      if (oldStyles) setStyles(JSON.parse(oldStyles))
    }
    if (localStorage.getItem('theme-editor-view') === 'exact') setView('exact')
    const savedGroups = localStorage.getItem('theme-editor-groups')
    if (savedGroups) {
      const groups: string[] = JSON.parse(savedGroups)
      // Sections added since the groups were saved start open.
      if (!localStorage.getItem('theme-editor-has-footer')) groups.push('Footer')
      setExpandedGroups(new Set(groups))
    }
    localStorage.setItem('theme-editor-has-footer', '1')
    if (localStorage.getItem('theme-editor-all-colors') === 'true') setShowAllColors(true)
    setLoaded(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const applyThemeToElement = useCallback(
    (
      el: HTMLElement,
      newColors: Record<string, string>,
      newRadius: number,
      newStyles: Record<string, string>
    ) => {
      for (const group of THEME_GROUPS) {
        for (const color of group.colors) {
          const privanaVar = color.variable.replace('--', '--privana-')
          const value = newColors[color.variable]
          if (value) el.style.setProperty(privanaVar, value)
          else el.style.removeProperty(privanaVar)
        }
      }
      if (newRadius === DEFAULT_RADIUS) el.style.removeProperty('--privana-radius')
      else el.style.setProperty('--privana-radius', `${newRadius}rem`)
      for (const { variable } of STYLE_SETTINGS) {
        if (newStyles[variable]) el.style.setProperty(variable, newStyles[variable])
        else el.style.removeProperty(variable)
      }
      // The SDK reads its effective theme from `color-scheme` (e.g. to match
      // the MoonPay widget) — declare it alongside the variable overrides.
      el.style.colorScheme = isDark ? 'dark' : 'light'
    },
    [isDark]
  )

  const applyTheme = useCallback(
    (newColors: Record<string, string>, newRadius: number, newStyles: Record<string, string>) => {
      const targets = document.querySelectorAll<HTMLElement>('[data-privana]')
      targets.forEach((el) => applyThemeToElement(el, newColors, newRadius, newStyles))
    },
    [applyThemeToElement]
  )

  // Only values that pass the checks reach the preview and the export.
  const safeLight = useMemo(() => validColors(lightColors), [lightColors])
  const safeDark = useMemo(() => validColors(darkColors), [darkColors])
  const sharedStyles = useMemo(() => validStyles(styles), [styles])
  const darkStyles = useMemo(() => validStyles(stylesDark), [stylesDark])
  // What the preview shows right now: the changes for the mode it's in.
  const safeColors = useMemo(
    () => changedColors(isDark, safeLight, safeDark),
    [isDark, safeLight, safeDark]
  )
  // Colors have separate light and dark values; other settings one for both.
  const styleMode = useCallback(
    ({ kind }: StyleSetting): 'same' | 'split' => (kind === 'color' ? 'split' : 'same'),
    []
  )
  // A setting's dark mode value. Separate and empty means Privana's dark
  // default where there is one; otherwise the light value carries over (CSS).
  const darkStyleValue = useCallback(
    (setting: StyleSetting) =>
      styleMode(setting) === 'same'
        ? sharedStyles[setting.variable]
        : (darkStyles[setting.variable] ??
          (hasOwnDarkDefault(setting.def) ? undefined : sharedStyles[setting.variable])),
    [styleMode, sharedStyles, darkStyles]
  )
  const safeStyles = useMemo(() => {
    if (!isDark) return sharedStyles
    const out: Record<string, string> = {}
    for (const setting of STYLE_SETTINGS) {
      const value = darkStyleValue(setting)
      if (value) out[setting.variable] = value
    }
    return out
  }, [isDark, sharedStyles, darkStyleValue])

  useEffect(() => {
    applyTheme(safeColors, radius, safeStyles)
    // Read back the values the SDK ends up using, for the little previews.
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>('[data-privana]')
      if (!el) return
      const computed = getComputedStyle(el)
      const next: Record<string, string> = {}
      for (const { variable } of STYLE_SETTINGS) {
        next[variable] = computed.getPropertyValue(variable).trim()
      }
      setEffective(next)
    })
    return () => cancelAnimationFrame(frame)
  }, [safeColors, radius, safeStyles, applyTheme, isDark])

  useEffect(() => {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof HTMLElement) {
            if (node.hasAttribute('data-privana')) {
              applyThemeToElement(node, safeColors, radius, safeStyles)
            }
            const nested = node.querySelectorAll<HTMLElement>('[data-privana]')
            nested.forEach((el) => applyThemeToElement(el, safeColors, radius, safeStyles))
          }
        }
      }
    })

    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [safeColors, radius, safeStyles, applyThemeToElement])

  useEffect(() => {
    if (!loaded) return
    let saved = true
    try {
      localStorage.setItem('theme-editor-mode', isDark ? 'dark' : 'light')
      localStorage.setItem('theme-editor-groups', JSON.stringify([...expandedGroups]))
      localStorage.setItem('theme-editor-all-colors', String(showAllColors))

      localStorage.setItem(
        'theme-editor-v3',
        JSON.stringify({
          light: lightColors,
          dark: darkColors,
          styles,
          stylesDark,
          rows: rowModes,
          radius,
        })
      )
      // Where the page can't keep data (storage blocked), it's only in memory.
      saved = typeof Storage !== 'undefined' && localStorage instanceof Storage
    } catch {
      saved = false
    }
    if (!saved) return setSaveState('unavailable')
    // A short "Saving…" after each change, but not on first load.
    if (!firstSave.current) setSaveState('saving')
    firstSave.current = false
    const t = setTimeout(() => setSaveState('saved'), 600)
    return () => clearTimeout(t)
  }, [
    lightColors,
    darkColors,
    styles,
    stylesDark,
    rowModes,
    radius,
    isDark,
    expandedGroups,
    showAllColors,
    loaded,
  ])

  // Switch the preview to the mode of the field being edited.
  const showMode = (mode: 'light' | 'dark') => {
    if ((mode === 'dark') !== isDark) setTheme(mode)
  }

  // An emptied field goes back to the default.
  // Sets one color; empty removes it. The brand color brings readable text
  // on it along (dark or light), as that has no field of its own.
  const withColor = (prev: Record<string, string>, variable: string, value: string) => {
    let next = value.trim() ? { ...prev, [variable]: value } : without(prev, variable)
    if (variable === '--primary')
      next = /^#[0-9a-f]{6}$/i.test(value.trim())
        ? { ...next, '--primary-foreground': readableText(value.trim()) }
        : without(next, '--primary-foreground')
    return next
  }
  const setLight = (variable: string, value: string) =>
    setLightColors((prev) => withColor(prev, variable, value))
  const setDark = (variable: string, value: string) =>
    setDarkColors((prev) => withColor(prev, variable, value))
  const resetColor = (variable: string) => {
    const gone = variable === '--primary' ? [variable, '--primary-foreground'] : [variable]
    setLightColors((prev) => without(prev, ...gone))
    setDarkColors((prev) => without(prev, ...gone))
    setRowModes((prev) => without(prev, variable) as typeof prev)
  }
  const resetStyle = (variable: string) => {
    setStyles((prev) => without(prev, variable))
    setStylesDark((prev) => without(prev, variable))
    setRowModes((prev) => without(prev, variable) as typeof prev)
  }

  const showStatus = (next: NonNullable<typeof status>) => {
    setStatus(next)
    if (statusTimer.current) clearTimeout(statusTimer.current)
    statusTimer.current = setTimeout(() => setStatus(null), next.undo ? 8000 : 4000)
  }

  const handleReset = () => {
    const before = { lightColors, darkColors, styles, stylesDark, radius }
    clearTheme()
    showStatus({
      tone: 'info',
      text: 'Reset to the Privana default.',
      undo: () => {
        setLightColors(before.lightColors)
        setDarkColors(before.darkColors)
        setStyles(before.styles)
        setStylesDark(before.stylesDark)
        setRadius(before.radius)
        setStatus(null)
      },
    })
  }

  const clearTheme = () => {
    setLightColors({})
    setDarkColors({})
    setStyles({})
    setStylesDark({})
    setRadius(DEFAULT_RADIUS)
    localStorage.removeItem('theme-editor-v3')
    localStorage.removeItem('theme-editor-v2-styles')
    localStorage.removeItem('theme-editor-v2-colors')
    localStorage.removeItem('theme-editor-v2-radius')
    const targets = document.querySelectorAll<HTMLElement>('[data-privana]')
    targets.forEach((el) => {
      for (const group of THEME_GROUPS) {
        for (const color of group.colors) {
          el.style.removeProperty(color.variable.replace('--', '--privana-'))
        }
      }
      el.style.removeProperty('--privana-radius')
      el.style.removeProperty('color-scheme')
    })
  }

  const changeView = (next: 'simple' | 'exact') => {
    setView(next)
    localStorage.setItem('theme-editor-view', next)
  }

  // The brand color (and readable text on it) for both modes.
  const setBrand = (hex: string) => {
    setLightColors((prev) => ({
      ...prev,
      '--primary': hex,
      '--primary-foreground': readableText(hex),
    }))
    // A brand color that would vanish on the dark window (like black) is
    // white in dark mode.
    const darkBrand = (contrastRatio(hex, DARK_DEFAULTS['--card']) ?? 21) < 1.5 ? '#fafafa' : hex
    setDarkColors((prev) => ({
      ...prev,
      '--primary': darkBrand,
      '--primary-foreground': readableText(darkBrand),
    }))
    setRowModes((prev) => without(prev, '--primary', '--primary-foreground') as typeof prev)
    // Settings made from the brand color follow the new one: drop fixed values
    // for them (like a gradient typed in Exact values). Values that point at
    // the brand color (the Flat and Outline button styles) follow it already.
    const fixed = (map: Record<string, string>) => {
      const next = { ...map }
      for (const k of BRAND_BASED) if (next[k] && !next[k].includes('var(')) delete next[k]
      return next
    }
    setStyles(fixed)
    setStylesDark(fixed)
  }
  const brand = lightColors['--primary'] ?? LIGHT_DEFAULTS['--primary']

  const applyStep = (step: Step) => {
    setStyles((prev) => {
      const next = { ...prev }
      for (const [k, v] of Object.entries(step.styles)) {
        if (v) next[k] = v
        else delete next[k]
      }
      return next
    })
    if (step.radius !== undefined) setRadius(step.radius)
  }

  // Set several style values at once; an empty value goes back to the default.
  const setStyleValues = (values: Record<string, string>) => {
    setStyles((prev) => {
      const next = { ...prev }
      for (const [k, v] of Object.entries(values)) {
        if (v.trim()) next[k] = v
        else delete next[k]
      }
      return next
    })
  }

  // One corner value: buttons and fields use it as typed; panels and windows
  // follow it, capped at the Privana defaults (16px and 24px).
  const setCorners = (value: string) => {
    // Typing a step's value (e.g. 10px = Medium) applies that step exactly.
    const step = CORNER_STEPS.find((c) => c.styles['--privana-button-radius'] === value.trim())
    if (step && value.trim()) {
      applyStep(step)
      return
    }
    const n = parseFloat(value)
    const r = Number.isNaN(n) ? null : value.trim().endsWith('rem') ? n * 16 : n
    setStyleValues({
      '--privana-button-radius': value,
      '--privana-field-radius': value,
      '--privana-panel-radius': r === null ? '' : `${Math.min(r, 16)}px`,
      '--privana-modal-radius': r === null ? '' : `${Math.min(Math.round(r * 1.5), 24)}px`,
    })
  }

  const toggleGroup = (label: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  // The theme as plain CSS for a site's stylesheet: one block for both modes,
  // and one for dark mode where it differs. It only lists settings changed
  // from the Privana default, and only Privana's own settings, each checked.
  // A value as exact CSS for one mode: var(--privana-…) replaced by what that
  // setting is in that mode, and colors written as hex codes.
  const exact = useCallback(
    (css: string, dark: boolean): string => {
      if (!loaded || !css) return css
      let out = css
      for (let n = 0; n < 5 && out.includes('var('); n++) {
        out = out.replace(/var\((--privana-[a-z-]+)\)/g, (whole, name: string) => {
          const color = '--' + name.slice('--privana-'.length)
          if (color in LIGHT_DEFAULTS) return resolveColor(color, dark, safeLight, safeDark)
          const setting = STYLE_SETTINGS.find((st) => st.variable === name)
          if (!setting) return whole
          return (
            (dark ? darkStyleValue(setting) : sharedStyles[name]) ||
            (dark && setting.def[1]) ||
            setting.def[0]
          )
        })
      }
      return colorsToHex(out)
    },
    [loaded, safeLight, safeDark, sharedStyles, darkStyleValue]
  )

  const exportLines = useMemo(() => {
    const css = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? hexToOklch(v) : v)
    const light: string[] = []
    const dark: string[] = []
    if (radius !== DEFAULT_RADIUS) light.push(`  --privana-radius: ${radius}rem;`)
    for (const [k, v] of Object.entries(changedColors(false, safeLight, safeDark))) {
      light.push(`  ${k.replace('--', '--privana-')}: ${css(v)};`)
    }
    for (const { variable } of STYLE_SETTINGS) {
      if (sharedStyles[variable])
        light.push(`  ${variable}: ${exact(sharedStyles[variable], false)};`)
    }
    for (const [k, v] of Object.entries(changedColors(true, safeLight, safeDark))) {
      dark.push(`  ${k.replace('--', '--privana-')}: ${css(v)};`)
    }
    for (const setting of STYLE_SETTINGS) {
      // Written again for dark mode when it has its own value, or when
      // Privana has its own dark default (which would win otherwise).
      const value = darkStyleValue(setting)
      const needed = darkStyles[setting.variable] || setting.def[1] !== undefined
      if (value && needed) dark.push(`  ${setting.variable}: ${exact(value, true)};`)
    }
    return { light, dark }
  }, [radius, safeLight, safeDark, sharedStyles, darkStyles, darkStyleValue, exact])
  const exportCount = exportLines.light.length + exportLines.dark.length

  const generateCSS = () => {
    const lines = [
      "/* Privana theme. Add it to your site's CSS.",
      '   It only lists settings changed from the Privana default. */',
      '[data-privana] {',
      ...exportLines.light,
      '}',
    ]
    if (exportLines.dark.length) {
      lines.push(
        '',
        '/* Dark mode. */',
        '[data-privana].dark, .dark [data-privana] {',
        ...exportLines.dark,
        '}'
      )
    }
    return lines.join('\n')
  }

  // Reads a theme made with Export. The pasted text is never used as
  // CSS: only known Privana settings are picked out, and each value is checked
  // again before it's used. Everything else is ignored and listed.
  const importTheme = () => {
    const text = importText.replace(/\/\*[\s\S]*?\*\//g, '')
    const colorVars = new Map(
      THEME_GROUPS.flatMap((g) =>
        g.colors.map((c) => [c.variable.replace('--', '--privana-'), c.variable] as const)
      )
    )
    const styleVars = new Set(STYLE_SETTINGS.map((s) => s.variable))
    // Each {…} block: the dark mode one has ".dark" in its selector.
    const blocks = [...text.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map(([, sel, body]) => ({
      dark: sel.includes('.dark'),
      body,
    }))
    if (!blocks.length) blocks.push({ dark: false, body: text })
    const hasLightBlock = blocks.some((b) => !b.dark)
    const nextLight: Record<string, string> = {}
    const nextDark: Record<string, string> = {}
    const nextStyles: Record<string, string> = {}
    const nextStylesDark: Record<string, string> = {}
    let nextRadius = DEFAULT_RADIUS
    let used = 0
    const skipped: string[] = []

    for (const block of blocks) {
      for (const [, name, raw] of block.body.matchAll(/(--[\w-]+)\s*:\s*([^;{}]*)/g)) {
        const value = raw.trim()
        if (name === '--privana-radius') {
          const rem = parseRadius(value)
          if (rem !== null) {
            nextRadius = rem
            used++
          } else skipped.push(`${name}: value not allowed`)
        } else if (UNUSED_COLORS.has(colorVars.get(name) ?? '')) {
          skipped.push(`${name}: not used in Privana's screens`)
        } else if (colorVars.has(name)) {
          const problem = colorProblem(value)
          if (problem) skipped.push(`${name}: ${problem}`)
          else {
            const target = block.dark ? nextDark : nextLight
            target[colorVars.get(name)!] = oklchToHex(value) ?? value
            used++
          }
        } else if (styleVars.has(name)) {
          const problem = value ? styleProblem(name, value) : 'Empty'
          if (problem) skipped.push(`${name}: ${problem}`)
          else {
            const target = block.dark && hasLightBlock ? nextStylesDark : nextStyles
            target[name] = normalizeStyle(name, value)
            used++
          }
        } else skipped.push(`${name}: not a Privana setting`)
      }
    }
    // Drop values that are the default anyway.
    for (const [k, v] of Object.entries(nextDark)) {
      if (same(v, DARK_DEFAULTS[k])) delete nextDark[k]
    }
    for (const [k, v] of Object.entries(nextLight)) {
      if (same(v, LIGHT_DEFAULTS[k])) delete nextLight[k]
    }
    // Settings written the same in both blocks use one value for both modes.
    const nextRows: Record<string, 'same' | 'split'> = {}
    for (const setting of STYLE_SETTINGS) {
      const k = setting.variable
      if (setting.kind !== 'color' || !(k in nextStylesDark)) continue
      if (same(nextStylesDark[k], nextStyles[k])) {
        delete nextStylesDark[k]
        nextRows[k] = 'same'
      } else nextRows[k] = 'split'
    }
    // Anything left besides our settings and selectors (other CSS rules, @import…).
    const rest = text
      .replace(/--[\w-]+\s*:\s*[^;{}]*;?/g, '')
      .replace(/\[data-privana\]|\.dark|[,{}\s]/g, '')
    if (rest) skipped.push('Other CSS that is not a Privana setting')

    if (!used) {
      setImportResult({
        ok: false,
        message: 'No Privana settings found. Paste a theme made with Export.',
        skipped,
      })
      return
    }
    setLightColors(nextLight)
    setDarkColors(nextDark)
    setStyles(nextStyles)
    setStylesDark(nextStylesDark)
    setRowModes(nextRows)
    setRadius(nextRadius)
    const message = `Imported ${used} ${used === 1 ? 'setting' : 'settings'}.`
    showStatus({ tone: 'success', text: message })
    // Keep the panel open only when something was ignored, so it can be listed.
    if (skipped.length) {
      setImportText('')
      setImportResult({ ok: true, message, skipped })
    } else closeImport()
  }

  // Nothing differs from the Privana default (ignoring values that failed the checks).
  const isDefaultTheme = exportCount === 0
  // Anything typed at all, including values that failed the checks.
  const hasChanges =
    radius !== DEFAULT_RADIUS ||
    Object.keys(lightColors).length > 0 ||
    Object.keys(darkColors).length > 0 ||
    Object.values(styles).some(Boolean) ||
    Object.values(stylesDark).some(Boolean)

  // Light and dark boxes for one setting: the mode the preview shows is
  // editable, the other is greyed out (click it to switch). In a shared row an
  // edit changes both boxes.
  const modePair = ({
    light,
    dark,
  }: {
    light: FieldProps
    dark: FieldProps
  }): { main: FieldProps; dark: FieldProps; joined: boolean } => ({
    joined: true,
    main: {
      ...light,
      inactive: isDark,
      onActivate: () => showMode('light'),
    },
    dark: {
      ...dark,
      inactive: !isDark,
      onActivate: () => showMode('dark'),
    },
  })

  // One color row in Exact values: always a light and a dark box.
  const renderColorRow = (color: ThemeColor) => {
    const v = color.variable
    const lightShown = lightColors[v] ?? LIGHT_DEFAULTS[v]
    const darkShown = darkColors[v] ?? DARK_DEFAULTS[v]
    const isDefault = lightColors[v] === undefined && darkColors[v] === undefined && !rowModes[v]
    const pair = modePair({
      light: {
        // Empty shows the default in grey: white text is a changed value.
        value: lightColors[v] ?? '',
        placeholder: LIGHT_DEFAULTS[v],
        arrowStart: LIGHT_DEFAULTS[v],
        onChange: (val) => setLight(v, val),
        preview: <Preview kind="color" value={lightShown} isDark={isDark} />,
        pickColor: lightShown,
        problem: colorProblem(lightShown),
      },
      dark: {
        value: darkColors[v] ?? '',
        placeholder: DARK_DEFAULTS[v],
        arrowStart: DARK_DEFAULTS[v],
        onChange: (val) => setDark(v, val),
        preview: <Preview kind="color" value={darkShown} isDark={isDark} />,
        pickColor: darkShown,
        problem: colorProblem(darkShown),
      },
    })
    return (
      <FieldRow
        key={v}
        label={color.label}
        isDark={isDark}
        isDefault={isDefault}
        onReset={() => resetColor(v)}
        {...pair.main}
        dark={pair.dark}
        joined={pair.joined}
        warning={contrastWarning(v)}
      />
    )
  }

  // One row for the other settings. Colors among them work like the color
  // rows; the rest (sizes, shadows…) always apply to both modes.
  // What ↑ puts in a field that has no number to step (like none): the
  // default, or for a shadow or border without one, a simple starting value.
  const arrowStartFor = (kind: StyleKind, def: string) => {
    if (/\d/.test(def)) return def
    if (kind === 'shadow') return '0 1px 3px #00000026'
    if (kind === 'border') return `1px solid ${exact('var(--privana-border)', isDark)}`
    return undefined
  }

  const renderStyleRow = (setting: StyleSetting) => {
    const { variable, label, kind, def } = setting
    if (kind === 'toggle') {
      return (
        <div key={variable} className="flex items-center justify-between gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-[11px]',
              isDark ? 'text-neutral-400' : 'text-neutral-500'
            )}
          >
            {label}
          </span>
          <PoweredByToggle isDark={isDark} styles={styles} onChange={setStyleValues} />
        </div>
      )
    }
    const value = styles[variable] ?? ''
    const darkValue = stylesDark[variable] ?? ''
    const canSplit = kind === 'color'
    const split = styleMode(setting) === 'split'
    const isDefault = !value && !darkValue && !rowModes[variable]
    // Values written with var() (by the Simple view) show as exact values;
    // editing one saves what's typed.
    const show = (v: string, dark: boolean) => (v.includes('var(') ? exact(v, dark) : v)
    if (canSplit) {
      // In a shared row both boxes show (and edit) the one value.
      const darkShown = split ? darkValue : value
      const setShared = (v: string) => {
        setStyles((prev) => ({ ...prev, [variable]: v }))
        setStylesDark((prev) => without(prev, variable))
      }
      const pair = modePair({
        light: {
          value: show(value, false),
          placeholder: exact(def[0], false),
          arrowStart: exact(def[0], false),
          onChange: split ? (v) => setStyles((prev) => ({ ...prev, [variable]: v })) : setShared,
          preview: (
            <Preview
              kind={kind}
              value={isDark ? sharedStyles[variable] || '' : (effective[variable] ?? '')}
              isDark={isDark}
            />
          ),
          pickColor: show(value, false),
          problem: styleProblem(variable, value),
        },
        dark: {
          value: show(darkShown, true),
          placeholder: exact(
            (split && hasOwnDarkDefault(def) ? def[1] : value || def[1] || def[0]) ?? '',
            true
          ),
          arrowStart: exact(def[1] || def[0], true),
          onChange: split
            ? (v) => setStylesDark((prev) => ({ ...prev, [variable]: v }))
            : setShared,
          preview: (
            <Preview
              kind={kind}
              value={isDark ? (effective[variable] ?? '') : darkShown}
              isDark={isDark}
            />
          ),
          pickColor: show(darkShown, true),
          problem: styleProblem(variable, darkShown),
        },
      })
      return (
        <FieldRow
          key={variable}
          label={label}
          isDark={isDark}
          isDefault={isDefault}
          onReset={() => resetStyle(variable)}
          {...pair.main}
          dark={pair.dark}
          joined={pair.joined}
          warning={contrastWarning(variable)}
        />
      )
    }
    return (
      <FieldRow
        key={variable}
        label={label}
        isDark={isDark}
        isDefault={isDefault}
        onReset={() => resetStyle(variable)}
        value={show(value, isDark)}
        placeholder={exact((isDark && def[1]) || def[0], isDark)}
        onChange={(v) => setStyles((prev) => ({ ...prev, [variable]: v }))}
        preview={<Preview kind={kind} value={effective[variable] ?? ''} isDark={isDark} />}
        problem={styleProblem(variable, value)}
        range={RANGES[variable]}
        cssKind={kind}
        sizeUnit={kind === 'radius' || kind === 'height' || kind === 'text'}
        arrowStart={arrowStartFor(kind, exact((isDark && def[1]) || def[0], isDark))}
        warning={
          (SPILL_SETTINGS.includes(variable) ? spillWarning : null) ?? contrastWarning(variable)
        }
      />
    )
  }

  const exportTheme = () => {
    if (isDefaultTheme) {
      showStatus({
        tone: 'info',
        text: 'Nothing to export yet. The theme is still the Privana default.',
      })
      return
    }
    navigator.clipboard.writeText(generateCSS()).then(
      () => showStatus({ tone: 'success', text: "Theme copied. Paste it into your site's CSS." }),
      () =>
        showStatus({ tone: 'error', text: "Couldn't copy. Allow clipboard access and try again." })
    )
  }

  const closeImport = () => {
    setImportOpen(false)
    setImportText('')
    setImportResult(null)
  }

  // Esc closes the import view.
  useEffect(() => {
    if (!importOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setImportOpen(false)
      setImportText('')
      setImportResult(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [importOpen])

  // Which mode the preview shows. Not a theme setting: both modes are edited together.
  const previewSwitch = (
    <Segmented
      isDark={isDark}
      value={isDark ? 'dark' : 'light'}
      onChange={(v) => showMode(v as 'light' | 'dark')}
      options={[
        {
          id: 'light',
          label: (
            <>
              <ModeIcon mode="light" />
              Light
            </>
          ),
        },
        {
          id: 'dark',
          label: (
            <>
              <ModeIcon mode="dark" />
              Dark
            </>
          ),
        },
      ]}
    />
  )

  return (
    <div
      className={cn(
        'flex h-full flex-col overflow-hidden transition-colors',
        isDark ? 'bg-neutral-900 text-neutral-200' : 'bg-neutral-50 text-neutral-800'
      )}
    >
      <div className={cn('flex shrink-0 items-center justify-between px-4 py-3')}>
        <div className="flex min-w-0 flex-col">
          <span
            className={cn(
              'text-xs font-semibold tracking-wide whitespace-nowrap uppercase',
              isDark ? 'text-neutral-400' : 'text-neutral-500'
            )}
          >
            Theme Editor
          </span>
          <span
            role="status"
            title={
              saveState === 'unavailable'
                ? "This page can't keep data. Use Export to keep a copy."
                : 'Every change is saved right away, in this browser only'
            }
            className={cn(
              'mt-0.5 text-[10px] whitespace-nowrap',
              saveState === 'unavailable'
                ? 'text-amber-500'
                : isDark
                  ? 'text-neutral-500'
                  : 'text-neutral-400'
            )}
          >
            {saveState === 'saving'
              ? 'Saving…'
              : saveState === 'saved'
                ? '✓ Auto-saved'
                : 'Not saved here'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={handleReset}
            disabled={!hasChanges}
            title={hasChanges ? 'Go back to the Privana default' : 'Already the Privana default'}
            className={toolbarButton(isDark, false)}
          >
            Reset
          </button>
          <button
            onClick={() => (importOpen ? closeImport() : setImportOpen(true))}
            aria-expanded={importOpen}
            title="Load a theme made with Export"
            className={toolbarButton(isDark, importOpen)}
          >
            Import
          </button>
          <button
            onClick={exportTheme}
            title={
              exportCount
                ? `Copy this theme as CSS (${exportCount} changed ${exportCount === 1 ? 'setting' : 'settings'})`
                : 'Copy this theme as CSS'
            }
            className={toolbarButton(isDark, false)}
          >
            Export
            {exportCount > 0 && <span className="ml-1 opacity-60">{exportCount}</span>}
          </button>
        </div>
      </div>

      {status && (
        <div
          role="status"
          className={cn(
            'flex shrink-0 items-start gap-2 px-4 pb-2 text-[11px]',
            status.tone === 'success' && (isDark ? 'text-emerald-400' : 'text-emerald-700'),
            status.tone === 'error' && (isDark ? 'text-red-400' : 'text-red-600'),
            status.tone === 'info' && (isDark ? 'text-neutral-300' : 'text-neutral-700')
          )}
        >
          <span className="flex-1">{status.text}</span>
          {status.undo && (
            <button
              onClick={status.undo}
              className="shrink-0 font-medium underline underline-offset-2 hover:opacity-70"
            >
              Undo
            </button>
          )}
        </div>
      )}

      {importOpen && (
        <div className="editor-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-3">
          <div className="-mt-1 flex items-center justify-between">
            <span
              className={cn(
                'text-[10px] font-semibold tracking-wider uppercase',
                isDark ? 'text-neutral-300' : 'text-neutral-700'
              )}
            >
              Import theme
            </span>
            <button
              onClick={closeImport}
              aria-label="Close import"
              title="Close (Esc)"
              className={cn(
                '-mr-1.5 flex size-6 items-center justify-center rounded-md transition-colors',
                'focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:outline-none',
                isDark
                  ? 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                  : 'text-neutral-500 hover:bg-neutral-200 hover:text-neutral-900'
              )}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                aria-hidden
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
          <p className={cn('text-[11px]', isDark ? 'text-neutral-400' : 'text-neutral-500')}>
            Paste a theme made with <span className="font-medium">Export</span>. It replaces your
            current settings. Only Privana settings are read, anything else is ignored.
          </p>
          <textarea
            ref={importBox}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={
              'Paste here, for example:\n\n[data-privana] {\n  --privana-primary: #1a73e8;\n}'
            }
            spellCheck={false}
            autoFocus
            aria-label="Theme to import"
            className={cn(
              'min-h-28 w-full shrink-0 resize-none overflow-hidden rounded-md border p-2 font-mono text-[11px] outline-none',
              isDark
                ? 'border-neutral-700 bg-neutral-800/60 text-neutral-200 placeholder:text-neutral-500 focus:border-neutral-400'
                : 'border-neutral-300 bg-white text-neutral-800 placeholder:text-neutral-400 focus:border-neutral-500'
            )}
          />
          {importResult && (
            <div className="space-y-0.5 text-[11px]">
              <p className={importResult.ok ? 'text-emerald-500' : 'text-red-500'}>
                {importResult.message}
              </p>
              {importResult.skipped.length > 0 && (
                <>
                  <p className={isDark ? 'text-neutral-400' : 'text-neutral-500'}>Ignored:</p>
                  <ul className="space-y-0.5 font-mono text-[10px] text-amber-500">
                    {importResult.skipped.map((item, i) => (
                      <li key={i} className="break-all">
                        {item}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          <div className="flex justify-end gap-1.5">
            <button onClick={closeImport} className={toolbarButton(isDark, false)}>
              {importResult?.ok ? 'Done' : 'Cancel'}
            </button>
            <button
              onClick={importTheme}
              disabled={!importText.trim()}
              className={toolbarButton(isDark, true)}
            >
              Import theme
            </button>
          </div>
        </div>
      )}

      {/* The settings are hidden while importing, so the paste box gets the room. */}
      <div
        className={cn(
          'editor-scroll flex-1 overflow-x-hidden overflow-y-auto',
          importOpen && 'hidden'
        )}
      >
        <div
          className={cn(
            'border-b px-4 pt-0.5 pb-3',
            isDark ? 'border-neutral-800' : 'border-neutral-200'
          )}
        >
          <Segmented
            isDark={isDark}
            value={view}
            onChange={(v) => changeView(v as 'simple' | 'exact')}
            options={[
              { id: 'simple', label: 'Simple' },
              { id: 'exact', label: 'Exact values' },
            ]}
          />
          {/* Light/dark preview, in both views. In Exact values it also lines up
              with the light and dark color columns below. */}
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <span className={cn('text-[11px]', isDark ? 'text-neutral-400' : 'text-neutral-500')}>
              Preview
            </span>
            <div className="w-[152px]">{previewSwitch}</div>
          </div>
        </div>

        {view === 'simple' ? (
          <>
            <EditorSection isDark={isDark} label="Brand color">
              <div className="grid grid-cols-6 gap-2">
                {BRAND_SWATCHES.map(({ name, hex }) => {
                  const isActive = same(brand, hex)
                  return (
                    <button
                      key={hex}
                      title={`${name} ${hex}`}
                      aria-label={name}
                      onClick={() => setBrand(hex)}
                      className={cn(
                        'aspect-square rounded-full border transition-transform hover:scale-110',
                        isDark ? 'border-neutral-700' : 'border-neutral-300',
                        isActive &&
                          (isDark
                            ? 'ring-2 ring-neutral-200 ring-offset-2 ring-offset-neutral-900'
                            : 'ring-2 ring-neutral-800 ring-offset-2 ring-offset-neutral-50')
                      )}
                      style={{ backgroundColor: hex }}
                    />
                  )
                })}
              </div>
              <div className="mt-2.5">
                <FieldRow
                  label="Custom"
                  warning={contrastWarning('--primary')}
                  value={brand}
                  isDefault={same(brand, LIGHT_DEFAULTS['--primary'])}
                  onReset={() => {
                    resetColor('--primary')
                    resetColor('--primary-foreground')
                  }}
                  onChange={setBrand}
                  preview={<Preview kind="color" value={brand} isDark={isDark} />}
                  pickColor={brand}
                  isDark={isDark}
                />
              </div>
              <p
                className={cn('mt-2 text-[10px]', isDark ? 'text-neutral-500' : 'text-neutral-400')}
              >
                Used in both light and dark mode.
              </p>
            </EditorSection>

            <EditorSection isDark={isDark} label="Corners">
              <div className="grid grid-cols-5 gap-1.5">
                {CORNER_STEPS.map((step) => (
                  <PictureButton
                    key={step.id}
                    isDark={isDark}
                    label={step.label}
                    isDefault={step.isDefault}
                    active={activeStep(CORNER_STEPS, styles) === step.id}
                    onClick={() => applyStep(step)}
                  >
                    <div
                      className={cn(
                        'h-5 w-9 border-2 border-current',
                        {
                          none: 'rounded-none',
                          small: 'rounded',
                          medium: 'rounded-md',
                          large: 'rounded-lg',
                          full: 'rounded-full',
                        }[step.id]
                      )}
                    />
                  </PictureButton>
                ))}
              </div>
              <div className="mt-2.5">
                <FieldRow
                  label="Custom"
                  value={styles['--privana-button-radius'] ?? ''}
                  placeholder="9999px"
                  isDefault={!styles['--privana-button-radius']}
                  onReset={() => setCorners('')}
                  onChange={setCorners}
                  sizeUnit
                  preview={
                    <Preview
                      kind="radius"
                      value={styles['--privana-button-radius'] || '9999px'}
                      isDark={isDark}
                    />
                  }
                  isDark={isDark}
                />
              </div>
            </EditorSection>

            <EditorSection isDark={isDark} label="Size">
              <div className="grid grid-cols-3 gap-1.5">
                {SIZE_STEPS.map((step) => (
                  <PictureButton
                    key={step.id}
                    isDark={isDark}
                    label={step.label}
                    isDefault={step.isDefault}
                    active={activeStep(SIZE_STEPS, styles) === step.id}
                    onClick={() => applyStep(step)}
                  >
                    <div
                      className="w-10 rounded-sm bg-current opacity-60"
                      style={{ height: { compact: 8, regular: 12, large: 16 }[step.id] }}
                    />
                  </PictureButton>
                ))}
              </div>
              <div className="mt-2.5 space-y-2">
                <FieldRow
                  label="Height"
                  value={styles['--privana-button-height'] ?? ''}
                  placeholder="56px"
                  isDefault={!styles['--privana-button-height']}
                  onReset={() =>
                    setStyleValues({ '--privana-button-height': '', '--privana-field-height': '' })
                  }
                  onChange={(v) =>
                    setStyleValues({ '--privana-button-height': v, '--privana-field-height': v })
                  }
                  preview={<Preview kind="height" value="" isDark={isDark} />}
                  isDark={isDark}
                  range={RANGES['--privana-button-height']}
                  sizeUnit
                  warning={spillWarning}
                />
                <FieldRow
                  label="Text size"
                  value={styles['--privana-button-text-size'] ?? ''}
                  placeholder="16px"
                  isDefault={!styles['--privana-button-text-size']}
                  onReset={() => setStyleValues({ '--privana-button-text-size': '' })}
                  onChange={(v) => setStyleValues({ '--privana-button-text-size': v })}
                  preview={<Preview kind="text" value="" isDark={isDark} />}
                  isDark={isDark}
                  range={RANGES['--privana-button-text-size']}
                  sizeUnit
                  warning={spillWarning}
                />
              </div>
            </EditorSection>

            <EditorSection isDark={isDark} label="Button style">
              <div className="grid grid-cols-3 gap-1.5">
                {BUTTON_STEPS.map((step) => (
                  <PictureButton
                    key={step.id}
                    isDark={isDark}
                    label={step.label}
                    isDefault={step.isDefault}
                    active={activeStep(BUTTON_STEPS, styles) === step.id}
                    onClick={() => applyStep(step)}
                  >
                    <div className="flex items-center gap-1">
                      <div
                        className="h-3.5 w-6 rounded-full"
                        style={
                          step.id === 'glossy'
                            ? {
                                background: `linear-gradient(${brand} 25%, oklch(from ${brand} calc(l * 0.94) c h))`,
                                boxShadow:
                                  'inset 0 1px 0 rgb(255 255 255 / 50%), 0 1px 2px rgb(0 0 0 / 25%)',
                              }
                            : step.id === 'outline'
                              ? { boxShadow: `inset 0 0 0 1.5px ${brand}` }
                              : { background: brand }
                        }
                      />
                      <div
                        className={cn(
                          'h-3.5 w-6 rounded-full',
                          step.id === 'glossy' && (isDark ? 'bg-neutral-700' : 'bg-white'),
                          step.id === 'flat' && (isDark ? 'bg-neutral-700' : 'bg-neutral-200'),
                          step.id === 'outline' &&
                            (isDark ? 'border border-neutral-500' : 'border border-neutral-300')
                        )}
                        style={
                          step.id === 'glossy'
                            ? {
                                boxShadow:
                                  'inset 0 -1px 2px rgb(0 0 0 / 12%), 0 1px 2px rgb(0 0 0 / 25%)',
                              }
                            : undefined
                        }
                      />
                    </div>
                  </PictureButton>
                ))}
              </div>
            </EditorSection>

            <div
              className={cn(
                'flex items-center justify-between border-b px-4 py-3',
                isDark ? 'border-neutral-800' : 'border-neutral-200'
              )}
            >
              <span
                className={cn(
                  'text-[10px] font-semibold tracking-wider uppercase',
                  isDark ? 'text-neutral-500' : 'text-neutral-400'
                )}
              >
                Powered by Privana
              </span>
              <PoweredByToggle isDark={isDark} styles={styles} onChange={setStyleValues} />
            </div>

            <p
              className={cn(
                'px-4 py-3 text-[11px]',
                isDark ? 'text-neutral-500' : 'text-neutral-400'
              )}
            >
              Need a specific value? Switch to Exact values.
            </p>
          </>
        ) : (
          <>
            {/* Same order as Simple: colors first (brand on top), then the parts. */}
            <Collapsible
              isDark={isDark}
              label="Colors"
              icon={<ComponentIcon group="Colors" />}
              open={expandedGroups.has('Colors')}
              onToggle={() => toggleGroup('Colors')}
            >
              {SHOWN_GROUPS.filter((_, i) => showAllColors || i < MAIN_COLOR_GROUPS).map(
                (group) => (
                  <div key={group.label} className="pt-4 first:pt-1">
                    <p
                      className={cn(
                        'mb-2 text-[10px] font-semibold tracking-wider uppercase',
                        isDark ? 'text-neutral-500' : 'text-neutral-400'
                      )}
                    >
                      {group.label}
                    </p>
                    <div className="space-y-2">{group.colors.map(renderColorRow)}</div>
                  </div>
                )
              )}
              {showAllColors &&
                STYLE_GROUPS.filter((g) => g.label === 'Status & wallet').map((group) => (
                  <div key={group.label} className="pt-4 first:pt-1">
                    <p
                      className={cn(
                        'mb-2 text-[10px] font-semibold tracking-wider uppercase',
                        isDark ? 'text-neutral-500' : 'text-neutral-400'
                      )}
                    >
                      {group.label}
                    </p>
                    <div className="space-y-2">{group.settings.map(renderStyleRow)}</div>
                  </div>
                ))}
              <button
                onClick={() => setShowAllColors((v) => !v)}
                className={cn(
                  'mt-3 text-[11px] font-medium underline-offset-2 hover:underline',
                  isDark ? 'text-neutral-300' : 'text-neutral-700'
                )}
              >
                {showAllColors
                  ? 'Show fewer colors'
                  : `Show all colors (${HIDDEN_COLOR_COUNT} more)`}
              </button>
            </Collapsible>
            {STYLE_GROUPS.filter((g) => g.label !== 'Status & wallet' && g.label !== 'Footer').map(
              (group) => (
                <Collapsible
                  key={group.label}
                  isDark={isDark}
                  label={group.label}
                  icon={<ComponentIcon group={group.label} />}
                  open={expandedGroups.has(group.label)}
                  onToggle={() => toggleGroup(group.label)}
                >
                  <div className="space-y-2">{group.settings.map(renderStyleRow)}</div>
                </Collapsible>
              )
            )}

            <Collapsible
              isDark={isDark}
              label="Badges & chips"
              icon={<ComponentIcon group="Badges & chips" />}
              open={expandedGroups.has('Badges & chips')}
              onToggle={() => toggleGroup('Badges & chips')}
            >
              <FieldRow
                label="Corners"
                isDark={isDark}
                isDefault={radius === DEFAULT_RADIUS && !radiusDraft}
                onReset={() => {
                  setRadius(DEFAULT_RADIUS)
                  setRadiusDraft(null)
                }}
                value={radiusDraft ?? (radius === DEFAULT_RADIUS ? '' : radiusPx(radius))}
                placeholder={radiusPx(DEFAULT_RADIUS)}
                onChange={(text) => {
                  setRadiusDraft(text)
                  if (!text.trim()) setRadius(DEFAULT_RADIUS)
                  else {
                    const rem = parseRadius(text)
                    if (rem !== null) setRadius(rem)
                  }
                }}
                preview={<Preview kind="radius" value={radiusPx(radius)} isDark={isDark} />}
                problem={
                  radiusDraft?.trim() && parseRadius(radiusDraft) === null
                    ? 'Use a number, like 10'
                    : null
                }
              />
            </Collapsible>

            {STYLE_GROUPS.filter((g) => g.label === 'Footer').map((group) => (
              <Collapsible
                key={group.label}
                isDark={isDark}
                label={group.label}
                icon={<ComponentIcon group={group.label} />}
                open={expandedGroups.has(group.label)}
                onToggle={() => toggleGroup(group.label)}
              >
                <div className="space-y-2">{group.settings.map(renderStyleRow)}</div>
              </Collapsible>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

// Line icons for the component groups.
function ComponentIcon({ group }: { group: string }) {
  const shapes: Record<string, React.ReactNode> = {
    Colors: (
      <>
        <path d="M12 22a10 10 0 1 1 10-10c0 2.2-1.8 3.5-4 3.5h-2a2 2 0 0 0-1.5 3.3A1.8 1.8 0 0 1 12 22Z" />
        <circle cx="7.5" cy="11" r="1" />
        <circle cx="10.5" cy="7" r="1" />
        <circle cx="15.5" cy="7.5" r="1" />
      </>
    ),
    Buttons: <rect x="3" y="7" width="18" height="10" rx="5" />,
    Inputs: (
      <>
        <rect x="2" y="6" width="20" height="12" rx="3" />
        <path d="M7 9.5v5" />
      </>
    ),
    'Modal & cards': (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M3 9h18" />
      </>
    ),
    Footer: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M3 15h18" />
      </>
    ),
    'Badges & chips': (
      <>
        <path d="M12.6 3H20a1 1 0 0 1 1 1v7.4a2 2 0 0 1-.6 1.4l-7.6 7.6a2 2 0 0 1-2.8 0l-5.4-5.4a2 2 0 0 1 0-2.8l7.6-7.6a2 2 0 0 1 1.4-.6Z" />
        <circle cx="16.5" cy="7.5" r="1" />
      </>
    ),
  }
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {shapes[group]}
    </svg>
  )
}

// The editor's buttons: a visible outline so they read as clickable, filled
// when selected (or for the main action), faded when there's nothing to do.
function toolbarButton(isDark: boolean, filled: boolean) {
  return cn(
    'rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors',
    'focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:outline-none',
    'disabled:cursor-not-allowed disabled:opacity-40',
    filled
      ? isDark
        ? 'border-neutral-100 bg-neutral-100 text-neutral-900 enabled:hover:bg-white'
        : 'border-neutral-900 bg-neutral-900 text-white enabled:hover:bg-neutral-700'
      : isDark
        ? 'border-neutral-700 bg-neutral-800 text-neutral-200 enabled:hover:border-neutral-500 enabled:hover:bg-neutral-700'
        : 'border-neutral-300 bg-white text-neutral-700 enabled:hover:border-neutral-400 enabled:hover:bg-neutral-100'
  )
}

// Show or hide the "Powered by Privana" footer in the SDK windows.
function PoweredByToggle({
  isDark,
  styles,
  onChange,
}: {
  isDark: boolean
  styles: Record<string, string>
  onChange: (values: Record<string, string>) => void
}) {
  const on = styles['--privana-powered-by'] !== 'none'
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Show Powered by Privana"
      title={on ? 'Shown (default)' : 'Hidden'}
      onClick={() => onChange({ '--privana-powered-by': on ? 'none' : '' })}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-full transition-colors',
        on
          ? isDark
            ? 'bg-neutral-200'
            : 'bg-neutral-800'
          : isDark
            ? 'bg-neutral-700'
            : 'bg-neutral-300'
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 left-0.5 size-4 rounded-full shadow-sm transition-transform',
          on ? 'translate-x-4' : 'translate-x-0',
          on && isDark ? 'bg-neutral-900' : 'bg-white'
        )}
      />
    </button>
  )
}

function Segmented({
  isDark,
  value,
  onChange,
  options,
}: {
  isDark: boolean
  value: string
  onChange: (id: string) => void
  options: { id: string; label: React.ReactNode }[]
}) {
  return (
    <div
      className={cn('flex gap-1 rounded-lg p-0.5', isDark ? 'bg-neutral-800' : 'bg-neutral-200')}
    >
      {options.map((option) => {
        const isActive = option.id === value
        return (
          <button
            key={option.id}
            onClick={() => onChange(option.id)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-medium transition-colors',
              isActive
                ? isDark
                  ? 'bg-neutral-700 text-neutral-100'
                  : 'bg-white text-neutral-900 shadow-sm'
                : isDark
                  ? 'text-neutral-400 hover:text-neutral-200'
                  : 'text-neutral-500 hover:text-neutral-700'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

function PictureButton({
  isDark,
  label,
  isDefault,
  active,
  onClick,
  children,
}: {
  isDark: boolean
  label: string
  isDefault?: boolean
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex flex-col items-center justify-start gap-1.5 rounded-md border px-1 pt-2.5 pb-1.5 text-[10px] transition-colors',
        active
          ? isDark
            ? 'border-neutral-400 bg-neutral-800 text-neutral-100'
            : 'border-neutral-800 bg-white text-neutral-900'
          : isDark
            ? 'border-neutral-800 text-neutral-500 hover:border-neutral-700 hover:text-neutral-300'
            : 'border-neutral-200 text-neutral-500 hover:border-neutral-300 hover:text-neutral-700'
      )}
    >
      <div className="flex h-5 items-center">{children}</div>
      <span className="leading-tight">
        {label}
        {isDefault && <span className="block text-[9px] opacity-60">(default)</span>}
      </span>
    </button>
  )
}

function Collapsible({
  isDark,
  label,
  icon,
  open,
  onToggle,
  children,
}: {
  isDark: boolean
  label: string
  icon?: React.ReactNode
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <div className={cn('border-b', isDark ? 'border-neutral-800' : 'border-neutral-200')}>
      <button
        onClick={onToggle}
        className={cn(
          'flex w-full items-center justify-between px-4 py-2.5 transition-colors',
          isDark ? 'hover:bg-neutral-800/50' : 'hover:bg-neutral-100'
        )}
      >
        <span
          className={cn(
            'flex items-center gap-2 text-xs font-semibold',
            isDark ? 'text-neutral-300' : 'text-neutral-600'
          )}
        >
          {icon && (
            <span
              className={cn(
                'flex w-5 shrink-0 items-center justify-center',
                isDark ? 'text-neutral-400' : 'text-neutral-500'
              )}
            >
              {icon}
            </span>
          )}
          {label}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className={cn(
            'shrink-0 transition-transform',
            isDark ? 'text-neutral-600' : 'text-neutral-400',
            open && 'rotate-180'
          )}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && <div className="px-4 pb-3">{children}</div>}
    </div>
  )
}

function EditorSection({
  isDark,
  label,
  children,
}: {
  isDark: boolean
  label: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('border-b px-4 py-3', isDark ? 'border-neutral-800' : 'border-neutral-200')}>
      <span
        className={cn(
          'mb-2 block text-[10px] font-semibold tracking-wider uppercase',
          isDark ? 'text-neutral-500' : 'text-neutral-400'
        )}
      >
        {label}
      </span>
      {children}
    </div>
  )
}
