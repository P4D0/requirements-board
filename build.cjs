const fs=require('fs')
const js=require('esbuild').buildSync({entryPoints:['app.js'],bundle:true,write:false,minify:true,nodePaths:[process.env.NODE_PATH||'node_modules']}).outputFiles[0].text
fs.writeFileSync('board.html',fs.readFileSync('template.html','utf8').replace('/*BUNDLE*/',()=>js.replace(/<\/script/gi,'<\\/script')))
