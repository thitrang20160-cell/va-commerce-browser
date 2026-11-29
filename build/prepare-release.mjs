export function prepareReleaseConfig(input,target,env={}){
 if(!['win','mac','linux'].includes(target))throw Error('RELEASE_TARGET_INVALID');
 const config=structuredClone(input);if(config.appId!=='com.vamoon.commerce-browser')throw Error('RELEASE_OSS_ONLY');
 if(/-(beta|rc)/.test(env.GITHUB_REF_NAME||''))config.publish.forEach(p=>p.channel='beta');
 if(target==='mac'){
  if(!env.CSC_LINK)Object.assign(config.mac,{identity:null,hardenedRuntime:false,notarize:false});
  else if(!((env.APPLE_ID&&env.APPLE_APP_SPECIFIC_PASSWORD&&env.APPLE_TEAM_ID)||(env.APPLE_API_KEY&&env.APPLE_API_KEY_ID&&env.APPLE_API_ISSUER)))config.mac.notarize=false;
 }
 return config;
}
export function isReleaseAsset(name){return /\.(exe|zip|dmg|AppImage|blockmap)$/.test(name)||/^(latest|beta|rc).*\.yml$/.test(name);}
