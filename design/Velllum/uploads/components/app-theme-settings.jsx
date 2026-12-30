(function () {
  const {useRef,useState}=React;
  const themes=window.VellumUI.AppThemes;
  function themeSwatch(tokens) {
    const colors=[tokens.background,tokens.foreground,tokens.primary];
    const rectangles=colors.map((color,index)=>`<rect x="${index*10}" width="10" height="18" fill="${color}"/>`).join('');
    return 'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="30" height="18" viewBox="0 0 30 18">${rectangles}</svg>`);
  }
  function AppThemeSettings({appearance,mode,onDeviceSettings}) {
    const preferences=themes.normalize(appearance);
    const [saving,setSaving]=useState(false),[error,setError]=useState('');
    const pending=useRef(false);
    async function update(patch) {
      if(pending.current||!onDeviceSettings)return;
      pending.current=true;setSaving(true);setError('');
      try {
        const receipt=await onDeviceSettings({appearance:patch});
        if(receipt?.status!=='applied')setError(receipt?.message||'The theme could not be saved. Try again.');
      } catch { setError('The theme could not be saved. Try again.'); }
      finally { pending.current=false;setSaving(false); }
    }
    const VSelect=window.VellumUI.VSelect;
    const sorted=[...themes.presets].sort((a,b)=>a.name.localeCompare(b.name));
    const options=[{value:'default',label:'Background',sub:'Use the selected static or live background'},...sorted.map(preset=>({value:preset.id,label:preset.name,sub:preset.tagline,icon:themeSwatch(preset[mode])}))];
    // OpenMausBot's skins as a browsable grid: a live miniature of each, its name and its line.
    const skins=themes.presets.filter(preset=>preset.skin);
    const [browsing,setBrowsing]=useState(false);
    const card=preset=>{const t=preset[mode]||preset.dark;return <button key={preset.id} type="button" className={'skin-card'+(preferences.dark_theme===preset.id?' on':'')} aria-pressed={preferences.dark_theme===preset.id} disabled={saving||!onDeviceSettings} onClick={()=>update({light_theme:preset.id,dark_theme:preset.id})}>
      <span className="skin-pv" style={{background:t.background}}><span style={{background:t.sidebar}}><i style={{background:t.secondary}}/><i style={{background:t.secondary,width:'70%'}}/></span><span><i style={{background:t.card,width:'62%'}}/><i style={{background:t.muted,width:'44%',marginLeft:'auto'}}/><i style={{background:t.primary,width:'30%'}}/></span></span>
      <span className="skin-nm" style={{background:t.popover,color:t.foreground}}>{preset.name}<small style={{color:t['muted-foreground']}}>{preset.tagline}</small></span></button>;};
    return <section className="app-theme-settings" aria-labelledby="app-theme-title">
      <h2 id="app-theme-title"><T>App theme</T></h2>
      <p><T>Choose a theme on a plain background. Light and Dark switch its appearance. Choosing a static or live background replaces the theme.</T></p>
      <div className="app-theme-row">
        <span><T>Theme</T></span>
        <VSelect ariaLabel={window.VellumI18n.t("App theme")} value={preferences.dark_theme} options={options} disabled={saving||!onDeviceSettings} onValueChange={value=>update({light_theme:value,dark_theme:value})}/>
      </div>
      {skins.length>0&&<div className="app-theme-row"><span><T>Themes</T></span><button type="button" className="skin-browse" aria-expanded={browsing} onClick={()=>setBrowsing(!browsing)}>{browsing?'Hide themes':'Browse themes'}</button></div>}
      {browsing&&<div className="skin-grid">{skins.map(card)}</div>}
      {error&&<p role="alert">{error}</p>}
      {saving&&<p role="status"><T>Saving appearance…</T></p>}
    </section>;
  }
  window.VellumUI.AppThemeSettings=AppThemeSettings;
})();
