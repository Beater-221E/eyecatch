// Run from the repository root, without opening the desktop or a WebView.
// & "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /out:.cache\library-test.exe /reference:System.IO.Compression.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll desktop\AssetLibrary.cs desktop\MonitorInfo.cs tests\native\AssetLibraryTest.cs
// & .\.cache\library-test.exe
using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Collections.Generic;
using System.Web.Script.Serialization;

namespace EyeCatch {
    static class AssetLibraryTest {
        const string Legacy=@"{""version"":1,""style"":""cel"",""background"":""gallery"",""hair"":40,""face"":67,""eyes"":39,""outline"":40,""exposure"":45,""warmth"":50,""rim"":54}";
        const string Profile=@"{""version"":2,""style"":""cel"",""hair"":40,""face"":67,""eyes"":39,""outline"":40,""exposure"":45,""warmth"":50,""rim"":54}";
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern bool CreateHardLink(string link,string file,IntPtr reserved);
        static void Assert(bool success,string what) {
            if(!success) throw new Exception(what);
        }
        static void Invalid(Action attempt,string what) {
            try {attempt();throw new Exception("Unexpectedly accepted "+what);}
            catch(InvalidDataException) {}
        }
        static void Missing(AssetLibrary library,string name) {
            try {library.Open(name);throw new Exception("Unexpected path or alias "+name);}
            catch(FileNotFoundException) {}
        }
        static string Write(string folder,string path,string data) {
            var target=Path.Combine(folder,path);
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            File.WriteAllText(target,data);
            return target;
        }
        static void WaitForRefresh(AssetLibrary library) {
            var timeout=DateTime.UtcNow.AddSeconds(8);
            while(DateTime.UtcNow<timeout) {
                if(library.Pending && library.Refresh()) return;
                Thread.Sleep(50);
            }
            throw new Exception("No asset change notification");
        }
        static void TestPresets(AssetLibrary library,string root,string preset) {
            var v1=Legacy.Replace(@"""background"":""gallery"",","");
            foreach(var bad in new[]{"{}","not JSON",Legacy.Replace("gallery","missing"),Legacy.Replace(@"""gallery""","null"),
                Legacy.Replace(@"""version"":1",@"""version"":2"),Profile.Replace(@"""version"":2",@"""version"":3"),
                Profile.Replace("cel","unknown"),Profile.Replace("67","101"),Profile.Replace("67","-1"),
                Profile.Replace("67","3.5"),Profile.Replace("67","true"),Profile.Replace("67",@"""67"""),
                Profile.Replace("face","unknown"),Profile.Replace("}",@",""extra"":0}")})
                Invalid(()=>library.SavePreset(bad),"invalid preset "+bad);
            var input=Path.Combine(root,"外部","方案");
            Write(input,"preset.json",Profile.Replace("}",@",""background"":""plain""}"));
            Invalid(()=>library.ImportFolder("preset",input),"v2 background on import");
            foreach(var source in new[]{Legacy,v1,Profile}) {
                var original=Write(input,"preset.json",source);
                var imported=library.ImportFolder("preset",input);
                Assert(File.ReadAllText(original)==source && File.ReadAllText(Path.Combine(preset,imported,"preset.json"))==source,
                    "Import preserves the original preset");
            }
            var json=new JavaScriptSerializer();
            var expected=json.Deserialize<Dictionary<string,object>>(Profile);
            int count=0;
            foreach(var source in new[]{Legacy,v1,Profile}) {
                var saved=library.SavePreset(source);
                if(count++==0) Assert(saved=="我的方案","First preset name");
                var values=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(preset,saved,"preset.json")));
                Assert(values.Count==9 && expected.All(p=>Object.Equals(values[p.Key],p.Value)),"Saved v2 without background");
            }
            Assert(library.Refresh() && library.Catalog.Count(i=>i.kind=="preset")==7,"Distinct presets and imported copies");
        }
        static void Test(string root) {
            using(var library=new AssetLibrary(root,Console.WriteLine)) {
                var model=library.Folder("model");
                var motion=library.Folder("motion");
                var scene=library.Folder("scene");
                var preset=library.Folder("preset");
                try {library.Folder("../");throw new Exception("Accepted arbitrary folder");}
                catch(ArgumentException) {}
                Write(model,@"测试.1\下级\角色.pmx","model");
                var image=Write(model,@"测试.1\下级\图.png","texture");
                Write(model,@"测试.1\下级\skip.cmd","skip");
                foreach(string name in new[]{"body.vmd","face.vmd","motion.json"})
                    Write(motion,@"dance\"+name,"dummy");
                Write(scene,@"白天\嵌套\场景\scene.json","{}");
                Write(preset,@"灯光\preset.json",Profile);
                Write(preset,@"灯光\aaa.json","{}");
                Write(preset,@"灯光\aaa\preset.json","{}");
                Write(root,@"Models\hbs-v6.glb","old");
                Write(model,"hbs-v6.glb","single");
                Write(motion,"bibideba.vmd","single");
                Write(preset,"profile.json",Profile);
                Write(scene,@"无效\wrong.vmd","wrong");
                using(var file=File.Create(Path.Combine(model,"hbs-v6.zip")))
                using(var zip=new ZipArchive(file,ZipArchiveMode.Create))
                using(var writer=zip.CreateEntry("character.pmx").Open()) writer.WriteByte(42);
                var bake="pose-"+new string('d',64);
                Write(root,"Physics/"+bake+".bin","poses");
                Write(root,"Physics/other.bin","skip");
                library.Start();
                Assert(library.Baked.Length==1 && library.Baked[0]==bake,"Only local offline bakes");
                using(var cached=library.Open(bake)) Assert(cached.Length==5,"Offline pose contents");
                Missing(library,"../Physics/"+bake);
                Assert(library.Catalog.Length==4,"Expected only valid top-level directories");
                Assert(library.Catalog.All(i=>i.id.StartsWith(i.kind+"-") && !i.id.Contains("/") && i.file==i.name+".zip"),"Opaque ID and virtual file");
                var item=library.Catalog.Single(i=>i.name=="测试.1");
                Assert(item.ext=="pmx" && item.entries.Single()=="下级/角色.pmx","Model descriptor");
                Assert(library.Catalog.Single(i=>i.kind=="motion").entries[0]=="body.vmd","Motion entry point");
                Assert(library.Catalog.Single(i=>i.kind=="scene").entries.Single()=="嵌套/场景/scene.json","Unicode path");
                var look=library.Catalog.Single(i=>i.kind=="preset");
                Assert(look.entries[0]=="preset.json","Prefer root preset.json");
                using(var s=library.Open(look.id))
                using(var zip=new ZipArchive(s,ZipArchiveMode.Read))
                    Assert(zip.Entries.First().FullName=="preset.json","Preset also first in renderer stream");
                foreach(var name in new[]{image,"hbs-v6.glb","performer.vrm","bibideba.vmd","hbs-v6.zip"}) Missing(library,name);
                using(var s=library.Open(item.id))
                using(var zip=new ZipArchive(s,ZipArchiveMode.Read))
                    Assert(zip.Entries.Count==2 && zip.GetEntry("下级/图.png").Length==7,"Model and texture in memory ZIP");
                File.WriteAllText(image,"new texture");
                WaitForRefresh(library);
                Assert(library.Catalog.Single(i=>i.id==item.id).revision!=item.revision,"Nested texture edit");
                Write(model,@"调色板\子目录\hbs-v6.glb","palette");
                WaitForRefresh(library);
                using(var s=library.Open("hbs-v6.glb"))
                using(var reader=new StreamReader(s)) Assert(reader.ReadToEnd()=="palette","Indexed palette bytes");
                var input=Path.Combine(root,"外部","资源");
                Write(input,@"A\model.vrm","actor");
                Write(input,@"A\作者说明.txt","terms");
                Write(input,"README.md","license");
                Write(input,"script.cmd","never run");
                var name1=library.ImportFolder("model",input);
                Write(input,@"A\model.vrm","new");
                var name2=library.ImportFolder("model",input);
                Assert(name1!=name2 && File.ReadAllText(Path.Combine(model,name1,@"A\model.vrm"))=="actor","No overwrite");
                Assert(File.Exists(Path.Combine(model,name1,@"A\作者说明.txt")) && File.Exists(Path.Combine(model,name1,"README.md")),"Author notes");
                Assert(!File.Exists(Path.Combine(model,name1,"script.cmd")) && File.Exists(Path.Combine(input,"script.cmd")),"No scripts copied or originals modified");
                Assert(library.Refresh() && library.Catalog.Count(i=>i.ext=="vrm")==2,"Imported directories indexed");
                Invalid(()=>library.ImportFolder("motion",input),"wrong category");
                Invalid(()=>library.ImportFolder("model",root),"recursive import");
                Invalid(()=>library.ImportFolder("model",Path.Combine(model,name1)),"nested import");
                var linked=Path.Combine(root,"link-test");
                Directory.CreateDirectory(linked);
                using(var held=File.Open(Path.Combine(input,@"A\model.vrm"),FileMode.Open,FileAccess.Read,FileShare.None)) {
                    try {library.ImportFolder("model",input);throw new Exception("Locked file copied");}
                    catch(IOException) {}
                }
                if(CreateHardLink(Path.Combine(linked,"linked.vrm"),Path.Combine(input,@"A\model.vrm"),IntPtr.Zero))
                    Invalid(()=>library.ImportFolder("model",linked),"hard link");
                else if(Marshal.GetLastWin32Error()==5) Console.WriteLine("Skipped NTFS link fixture (access denied)");
                else throw new Exception("Hard-link fixture failure "+Marshal.GetLastWin32Error());
                Assert(!Directory.EnumerateDirectories(Path.Combine(root,"Assets"),".import-*").Any(),"Partial import cleaned");
                TestPresets(library,root,preset);
                Directory.Move(Path.Combine(model,name1),Path.Combine(model,"新名称"));
                WaitForRefresh(library);
                Assert(library.Catalog.Any(i=>i.name=="新名称") && !library.Catalog.Any(i=>i.name==name1),"Rename");
                File.Delete(Path.Combine(model,"新名称",@"A\model.vrm"));
                WaitForRefresh(library);
                Assert(!library.Catalog.Any(i=>i.name=="新名称"),"Removal");
                Assert(MonitorInfo.RefreshRate(@"\\.\DISPLAY_DOES_NOT_EXIST")==60,"Refresh rate fallback");
            }
        }
        static void Main() {
            var cache=Path.GetFullPath(".cache");
            var root=Path.Combine(cache,"asset-test-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            try {Test(root);Console.WriteLine("Native asset library tests passed");}
            catch(Exception e) {
                Environment.ExitCode=1;
                for(var error=e;error!=null;error=error.InnerException) {
                    Console.Error.WriteLine(error.GetType().FullName);
                    Console.Error.WriteLine(error.Message);
                }
            }
            finally {
                if(Path.GetDirectoryName(Path.GetFullPath(root))==cache) Directory.Delete(root,true);
            }
        }
    }
}
