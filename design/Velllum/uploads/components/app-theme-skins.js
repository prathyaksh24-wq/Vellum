/* OpenMausBot's skins as Vellum app themes. Colours from OpenMausBot src/styles.css
 * (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors), projected onto the same
 * token names as the 21st.dev presets so app-themes.js applies them like any other theme.
 * Midnight follows the computer: Daylight when it is light, Midnight when it is dark. */
(function () {
  const ui = window.VellumUI = window.VellumUI || {};
  const list = ui.appThemePresets = ui.appThemePresets || [];
  // app, panel (sidebar), card, menu, raised, inset, hairline, ink, ink-secondary, accent, danger, tagline
  const S = {
    midnight: ['#121212', '#0e0e0e', '#1f1f1f', '#1f1f1f', '#202020', '#1b1b1b', '#383838', '#f5f5f5', '#a8a8a8', '#1084fe', '#ff5667', 'The original. Cool and dark.'],
    daylight: ['#fcfcfc', '#f5f5f5', '#efefef', '#ffffff', '#e4e4e4', '#e9e9e9', '#c9c9c9', '#1c1c1c', '#5b5b5b', '#126fd4', '#cd2834', 'Midnight in reverse. Near-white, ink-black bubbles.'],
    atelier: ['#f5f1eb', '#fbf8f2', '#ffffff', '#ffffff', '#ffffff', '#f5f1eb', '#c8bda8', '#1a1a18', '#6b6559', '#a05f25', '#a33a32', 'Daylight on paper, warm and quiet.'],
    foundry: ['#100e0b', '#171410', '#1e1a14', '#1e1a14', '#262019', '#0b0a08', '#3d3529', '#f4efe4', '#b0a696', '#d99a3e', '#e5534b', 'Night shift. Dark, warm, lit in brass.'],
    lagoon: ['#dfeceb', '#ecf4f3', '#ffffff', '#ffffff', '#ffffff', '#d5e8e5', '#aebfbd', '#14201f', '#4d5c5b', '#11736d', '#b3261e', 'Cool daylight. Porcelain and deep teal.'],
    graphite: ['#111214', '#181a1d', '#22252a', '#22252a', '#2a2d32', '#0d0e10', '#3b4048', '#f2f4f7', '#b3b8c2', '#4f75a2', '#e5534b', 'Quiet charcoal and softened steel blue.'],
    linen: ['#eceff3', '#f5f6f8', '#ffffff', '#ffffff', '#ffffff', '#e6e9ee', '#b4bbc5', '#1d2229', '#59616c', '#355f8a', '#b3261e', 'Clean daylight with a restrained navy accent.'],
    dusk: ['#121014', '#19161c', '#231f27', '#231f27', '#2b2630', '#0d0b0f', '#403847', '#f4eff6', '#b9afbd', '#765683', '#e5534b', 'Muted plum after dark, calm and low-key.'],
    meadow: ['#ffffff', '#f6f8f6', '#f1f5f2', '#ffffff', '#e9eeea', '#e7ece8', '#c9d3cc', '#0f1a13', '#3e4a42', '#1a7a48', '#b3261e', 'Fresh white with a calm green.'],
    pop: ['#fdf5ea', '#f6ebdb', '#ffffff', '#ffffff', '#efe3d1', '#f2e8d7', '#1b1613', '#1b1613', '#3a322d', '#7f52f0', '#c2272d', 'Cream paper, thick ink outlines, hard shadows. Chunky and cheerful.'],
    halloween: ['#110d16', '#17121e', '#201a29', '#1e1827', '#262030', '#1b1622', '#3b3048', '#f8efe2', '#c2b3cc', '#ff7f1f', '#ff5667', 'Plum after dark, lit in pumpkin orange.'],
    diwali: ['#100d1f', '#161229', '#1f1936', '#1d1834', '#282142', '#1a1530', '#392f5a', '#fff3e0', '#cdbfdc', '#ffb22e', '#ff5667', 'Indigo night, lit in marigold and diya gold.'],
    aurora: ['#0b0c0b', '#131413', '#1a1c1a', '#1a1c1a', '#1d1f1d', '#151715', '#343834', '#f2f5f2', '#a6aba6', '#3ccf73', '#ff5667', 'Near-black, crossed by a band of green light.'],
  };
  const tokens = id => {
    const [app, panel, card, menu, raised, inset, hairline, ink, ink2, accent, danger] = S[id];
    return {
      background: app, foreground: ink, card, 'card-foreground': ink, popover: menu, 'popover-foreground': ink,
      sidebar: panel, 'sidebar-foreground': ink, 'sidebar-accent': raised, 'sidebar-border': hairline, 'sidebar-ring': accent,
      primary: accent, 'primary-foreground': '#ffffff', secondary: raised, 'secondary-foreground': ink,
      accent: raised, 'accent-foreground': ink, muted: inset, 'muted-foreground': ink2, input: inset,
      border: hairline, ring: accent, destructive: danger, radius: '0.75rem',
      'chart-1': accent, 'chart-2': accent, 'chart-3': '#38d591', 'chart-4': '#ff9800', 'chart-5': ink2,
    };
  };
  const name = id => id[0].toUpperCase() + id.slice(1);
  for (const id of Object.keys(S)) {
    if (list.some(preset => preset.id === id)) continue;
    const pair = id === 'midnight' ? {light: tokens('daylight'), dark: tokens('midnight')} : {light: tokens(id), dark: tokens(id)};
    list.push({id, name: name(id), author: 'OpenMausBot', source: 'https://github.com/milind-soni/OpenMausBot', tagline: S[id][11], skin: true, ...pair});
  }
})();
