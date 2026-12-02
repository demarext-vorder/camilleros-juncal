import asyncio, glob, json, os, shutil, subprocess, time
from playwright.async_api import async_playwright
def mezclar(say,t_page):
    """Pone la voz (video/audio/*.wav) sobre el video, en el momento exacto en que arranca cada paso."""
    ent=["-i","/tmp/camijuncal-mudo.mp4"]; filt=[]; n=len(say)
    for i,s in enumerate(say):
        ent+=["-i",f"video/audio/{s['id']}.wav"]
        ms=max(0,int(s['t']-t_page-600+250))
        filt.append(f"[{i+1}:a]adelay={ms}|{ms}[a{i}]")
    mix="".join(f"[a{i}]" for i in range(n))+f"amix=inputs={n}:normalize=0:dropout_transition=0,volume=1.1,alimiter=limit=0.9[a]"
    subprocess.run(["ffmpeg","-y","-loglevel","error",*ent,"-filter_complex",";".join(filt+[mix]),"-map","0:v","-map","[a]","-c:v","copy","-c:a","aac","-b:a","128k","-movflags","+faststart","/tmp/camijuncal-demo.mp4"],check=True)
async def main():
    shutil.rmtree('/tmp/vid',ignore_errors=True)
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"])
        ctx=await br.new_context(viewport={"width":1280,"height":720},record_video_dir="/tmp/vid",record_video_size={"width":1280,"height":720})
        pg=await ctx.new_page(); t_page=time.time()*1000
        pg.on("console",lambda m: print("console:",m.text) if m.type in("error",) else None)
        await pg.goto("http://localhost:3222/video/storyboard.html")
        await pg.wait_for_function("window.__done===true",timeout=240000)
        print("err:",await pg.evaluate("window.__err||null"))
        say=await pg.evaluate('window.__say')
        await pg.screenshot(path="/tmp/shots/v_last.png")
        await ctx.close(); await br.close()
    f=glob.glob('/tmp/vid/*.webm')[0]
    subprocess.run(["ffmpeg","-y","-loglevel","error","-ss","0.6","-i",f,"-c:v","libx264","-pix_fmt","yuv420p","-crf","23","-preset","medium","-r","30","-movflags","+faststart","/tmp/camijuncal-mudo.mp4"],check=True)
    mezclar(say,t_page)
    print(os.path.getsize('/tmp/camijuncal-demo.mp4')/1e6,"MB")
asyncio.run(main())
