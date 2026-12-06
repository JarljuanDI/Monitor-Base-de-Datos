/**
 * Espejo en JS de los tokens de `index.css`.
 * Recharts pinta atributos SVG, que no resuelven `var(--x)`, así que los
 * gráficos consumen estos hex directamente. Si cambias un token, cámbialo
 * en ambos sitios.
 *
 * Las series siguen una paleta validada para daltonismo sobre la superficie
 * oscura (#0e0e11): CVD ΔE ≥ 8 entre adyacentes y ≥ 3:1 de contraste.
 */
export const viz = {
  plane: '#050506',
  surface: '#0e0e11',
  elevated: '#16161a',
  grid: '#1f1f24',
  axis: '#2a2a31',
  inkMuted: '#8a8f98',
  ink2: '#b4b8c2',
  ink: '#ededef',
  accent: '#5e6ad2',
  accentText: '#8b95e8',
  series: ['#3987e5', '#d95926', '#199e70', '#c98500'],
  status: {
    good: '#0ca30c',
    warning: '#fab219',
    serious: '#ec835a',
    critical: '#d03b3b',
  },
}

/** Mapa de estado de salud → token + etiqueta. El color nunca va solo. */
export const healthLevels = {
  good: { label: 'Saludable', color: viz.status.good },
  warning: { label: 'Atención', color: viz.status.warning },
  serious: { label: 'Degradado', color: viz.status.serious },
  critical: { label: 'Crítico', color: viz.status.critical },
}
