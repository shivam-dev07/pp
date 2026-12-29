import {chromium} from 'playwright'
import {resolve} from 'node:path'
import {mkdirSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
mkdirSync('shots',{recursive:true})
const browser=await chromium.launch({args:['--no-sandbox']})
const errors=[]
const page=await browser.newPage({viewport:{width:960,height:780},recordVideo:{dir:'shots',size:{width:960,height:780}}})
page.on('pageerror',e=>{errors.push(e.message);console.log('Browser error',e.message)})
const url='file://'+resolve('apps/web/public/mela.html')
for(const scene of ['','?bite','?fall']){
 await page.goto(url+scene)
 await page.waitForTimeout(720)
 await page.locator('canvas').screenshot({path:'shots/'+(scene.slice(1)||'menu')+'.png'})
 const img=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=544;c.height=306;c.getContext('2d').drawImage(document.querySelector('canvas'),0,0,544,306);return c.toDataURL('image/jpeg',.67).split(',')[1]})
 for(let i=0;i<img.length;i+=3000)console.log('IMG'+(scene.slice(1)||'menu')+' '+img.slice(i,i+3000))
}
await page.setViewportSize({width:1920,height:1310})
for(const scene of ['','?bite','?fall']){
 await page.goto(url+scene)
 await page.waitForTimeout(600)
 await page.locator('canvas').screenshot({path:'shots/large-'+(scene.slice(1)||'menu')+'.png'})
}
await page.setViewportSize({width:960,height:780})
await page.goto(url)
await page.getByText('Saanp Seedhi',{exact:true}).click()
await page.getByText('Skip',{exact:true}).click()
await page.getByText('Lock ✓',{exact:true}).click()
await page.getByText('Locked ✓',{exact:true}).waitFor()
await page.getByText('Dhakka Mukki',{exact:true}).first().click()
await page.getByText('Skip',{exact:true}).click()
await page.locator('#dash').click()
await page.waitForTimeout(500)
assert.deepEqual(errors,[])
console.log('PASS browser lobby, board vote lock, arena dash')
await page.close()
if(process.env.GITHUB_SHA){
 for(const cdn of ['raw.githack.com','rawcdn.githack.com']){
  const tab=await browser.newPage()
  tab.on('pageerror',e=>console.log('CDN browser error',e.message.slice(0,180)))
  tab.on('response',r=>console.log('CDN',r.status(),r.url().split('?')[0].slice(0,170)))
  try{
   await tab.goto('https://'+cdn+'/'+process.env.GITHUB_REPOSITORY+'/'+process.env.GITHUB_SHA+'/docs/party-games/preview.html',{timeout:25000})
   await tab.getByText('Dhakka Mukki',{exact:true}).first().click({timeout:5000})
   await tab.getByText('Practice push',{exact:true}).waitFor({timeout:5000})
   console.log('PASS hosted browser preview',cdn)
  }catch(e){console.log('Preview check failed',cdn,e.message.slice(0,240),(await tab.locator('body').innerText()).slice(0,180))}
  await tab.close()
 }
}
await browser.close()