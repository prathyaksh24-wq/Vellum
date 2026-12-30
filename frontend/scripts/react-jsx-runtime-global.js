const React = window.React;
export const Fragment = React.Fragment;
export function jsx(type, props, key) {
  return React.createElement(type, key === undefined ? props : { ...props, key });
}
export const jsxs = jsx;
export function jsxDEV(type, props, key) {
  return jsx(type, props, key);
}
