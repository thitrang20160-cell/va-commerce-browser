const fs=require('node:fs'),path=require('node:path');
module.exports=async context=>{
 if(context.packager.appInfo.id!=='com.vamoon.commerce-browser')return;
 const root=context.packager.info.appDir,mode=JSON.parse(fs.readFileSync(path.join(root,'src','mode.json')));
 if(mode.defaultMode!=='oss')throw Error('OSS_BUILD_REQUIRES_CLEAN_EXPORT');
 const walk=dir=>{for(const item of fs.readdirSync(dir,{withFileTypes:true})){if(['node_modules','.git','dist'].includes(item.name))continue;const file=path.join(dir,item.name);if(item.isDirectory())walk(file);else if(/^(internal-.*|sellerstar-.*|device-relay|cloud-relay)\.(js|cjs)$|^electron-builder\.pro\.json$|^\.env|\.(pem|key)$/.test(item.name))throw Error('OSS_PRIVATE_FILE_REJECTED');}};walk(root);
};
