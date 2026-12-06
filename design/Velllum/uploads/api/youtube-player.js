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
  window.VellumApi.youtubePlayer = {
    resolve: (video, signal) => client.request(base+'/player?'+new URLSearchParams({video}),{cache:'no-store',signal})
      .then(info => ({...info, hls: mediaBase()+info.hls})),
  };
})();
