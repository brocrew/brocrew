import { freemem } from 'node:os'
const blocks = []
for (let i=0; i<Number(process.argv[2]) && freemem()>6*1024**3; i++) {
  blocks.push(Buffer.alloc(64*1024**2,i+1))
}
const touch = setInterval(()=>{
  for (const block of blocks) {
    for (let i=0;i<block.length;i+=4096) block[i] ^= 1
  }
}, 3000)
process.once('disconnect',()=>clearInterval(touch))
process.send({bytes:blocks.length*64*1024**2,available:freemem(),resident:process.memoryUsage.rss()})
