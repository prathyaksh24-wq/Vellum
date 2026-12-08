(function () {
  const client = window.VellumApi.client;
  const base = '/api/plugins/youtube';
  // Media requests come from <video>/hls.js, so they need the backend's origin, on
  // the same loopback hostname as the page (as local music does).
  function mediaBase(){
    const url=new URL(client.backendBase());
    if(['localhost','127.0.0.1','[::1]'].includes(url.hostname) && ['localhost','127.0.0.1','[::1]'].includes(location.hostname))url.hostname=location.hostname;
    return url.origin;
  }
  const get = (path, params, signal) => client.request(base+path+(params?'?'+new URLSearchParams(params):''),{cache:'no-store',signal});
  window.VellumApi.youtubePlayer = {
    // attempt: how many times playing it has failed, so the backend tries another stream.
    resolve: (video, signal, attempt) => get('/player',attempt?{video,attempt}:{video},signal).then(info => ({...info, hls: mediaBase()+info.hls,
      captions: (info.captions||[]).map(track => ({...track, src: mediaBase()+track.src}))})),
    watch: (video, signal) => get('/watch',{video},signal),
    related: (token, signal) => get('/related',{token},signal),
    comments: (token, signal) => get('/comments',{token},signal),
    // Warms a video's stream and watch page (hovered thumbnail, autoplay's next video).
    prefetch: video => client.request(base+'/prefetch?'+new URLSearchParams({video}),{method:'POST'}),
    session: signal => get('/session',null,signal),
    report: body => client.request(base+'/session/report',client.jsonOptions('POST',body)),
    home: (signal, {fresh=false}={}) => get('/home',fresh?{fresh:'true'}:null,signal),
    history: ({offset=0,limit=60}={}, signal) => get('/watch-history',{offset,limit},signal),
    search: ({q,sort,date,type,duration}, signal) => get('/search',Object.fromEntries(Object.entries({q,sort,date,type,duration}).filter(([,v]) => v)),signal),
    more: (token, endpoint, signal) => get('/more',{token,endpoint},signal),
    suggest: (q, signal) => get('/suggest',{q},signal),
    channel: ({id,tab,query}, signal) => get('/channel',Object.fromEntries(Object.entries({id,tab,query}).filter(([,v]) => v)),signal),
    playlist: (id, signal) => get('/playlist',{id},signal),
    navigate: args => window.VellumApi.appActions.dispatch({action_id:'youtube.navigate',arguments:args},{source:'ui'}),
    // Player commands go through the youtube.player App Action, the same one Vellum uses.
    control: args => window.VellumApi.appActions.dispatch({action_id:'youtube.player',arguments:args},{source:'ui'}),
    feed: ({offset=0,limit=60,channelId=''}={}, signal) => get('/feed',{offset,limit,channel_id:channelId},signal),
    refresh: () => client.request(base+'/feed/refresh',{method:'POST'}),
    subscriptions: signal => get('/subscriptions',null,signal),
    // Extras: SponsorBlock and DeArrow are asked by hash prefix; Return YouTube Dislike by video id.
    sponsorblock: (video, categories, signal) => get('/sponsorblock',{video,categories:categories.join(',')},signal),
    branding: (ids, signal) => get('/branding',{ids:ids.join(',')},signal),
    // Channel icons for videos listed without one (watch history).
    channelIcons: ids => get('/channel-icons',{ids:ids.join(',')}),
    // The bell: new uploads, sharing their read state with Vellum's Notifications.
    notifications: signal => get('/notifications',null,signal),
    readNotifications: ids => window.VellumApi.appActions.dispatch({action_id:'automation.notifications.read',arguments:{ids}},{source:'ui'}),
    // The account history that Vellum's signed-in Browser can read.
    historyStatus: () => get('/history/status'),
    refreshHistory: () => window.VellumApi.appActions.dispatch({action_id:'youtube.history.refresh',arguments:{}},{source:'ui'}),
    votes: (video, signal) => get('/votes',{video},signal),
    shorts: ({token='',seed=''}={}, signal) => get('/shorts',Object.fromEntries(Object.entries({token,seed}).filter(([,v]) => v)),signal),
    liveChat: (token, signal) => get('/live-chat',{token},signal),
    downloads: signal => get('/downloads',null,signal),
    // Downloads start through the youtube.download App Action, the same one Vellum uses.
    download: args => window.VellumApi.appActions.dispatch({action_id:'youtube.download',arguments:args},{source:'ui'}),
    cancelDownload: id => client.request(base+'/downloads/'+encodeURIComponent(id)+'/cancel',{method:'POST'}),
    removeDownload: id => client.request(base+'/downloads/'+encodeURIComponent(id),{method:'DELETE'}),
    clearDownloads: () => client.request(base+'/downloads',{method:'DELETE'}),
    revealDownload: id => client.request(base+'/downloads/reveal?'+new URLSearchParams({id:id||''}),{method:'POST'}),
  };
})();
