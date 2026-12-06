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
    resolve: (video, signal) => get('/player',{video},signal).then(info => ({...info, hls: mediaBase()+info.hls})),
    feed: ({offset=0,limit=60,channelId=''}={}, signal) => get('/feed',{offset,limit,channel_id:channelId},signal),
    refresh: () => client.request(base+'/feed/refresh',{method:'POST'}),
    subscriptions: signal => get('/subscriptions',null,signal),
  };
})();
