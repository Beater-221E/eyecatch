using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

namespace EyeCatch {
    // Only these fields cross the WebView bridge. Paths on disk never come from JS.
    internal sealed class CatalogItem {
        public string id, kind, name, ext, file, revision;
        public string[] entries;
    }

    internal sealed class AssetLibrary : IDisposable {
        const long MaxBytes=192L*1024*1024;
        const int MaxFiles=4096;
        static readonly Dictionary<string,string> Folders=new Dictionary<string,string> {
            {"model","Models"}, {"motion","Motions"}, {"scene","Scenes"}, {"preset","Presets"}
        };
        // The first entry describes the preferred primary file within each folder.
        static readonly Dictionary<string,string[]> Formats=new Dictionary<string,string[]> {
            {"model",new[]{"vrm","glb","gltf","pmx","pmd"}},
            {"motion",new[]{"vmd","vrma","bvh"}},
            {"scene",new[]{"json","glb","gltf","pmx","pmd","hdr","exr","png","jpg","jpeg","webp"}},
            {"preset",new[]{"json"}}
        };
        static readonly string[] Textures={"png","jpeg","jpg","bmp","webp","tga","sph","spa","bin"};
        static readonly StringComparer Same=StringComparer.OrdinalIgnoreCase;
        sealed class Source {
            internal CatalogItem item;
            internal string path;
            internal string[] files;
            internal int size;
        }
        readonly string assets;
        readonly Action<string> log;
        readonly object sync=new object(), scanLock=new object();
        readonly HashSet<string> dirty=new HashSet<string>(Same);
        volatile Dictionary<string,Source> index=new Dictionary<string,Source>();
        FileSystemWatcher watcher;
        DateTime due=DateTime.MaxValue;
        bool full=true,disposed;
        int retries;

        internal AssetLibrary(string root,Action<string> log) {
            this.log=log;
            assets=Path.Combine(Path.GetFullPath(root),"Assets");
            baked=Path.Combine(Path.GetFullPath(root),"Physics");
        }
        readonly string baked;
        internal string[] Baked=new string[0];
        internal CatalogItem[] Catalog {get;private set;}

        static void CheckPath(string path) {
            if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
                throw new InvalidDataException("不支持链接或联接目录");
        }
        static void EnsureFolder(string path) {
            Directory.CreateDirectory(path);
            CheckPath(path);
        }
        internal string Folder(string kind) {
            string folder;
            if(!Folders.TryGetValue(kind,out folder)) throw new ArgumentException("未知素材类别");
            EnsureFolder(assets);
            var path=Path.Combine(assets,folder);
            EnsureFolder(path);
            return path;
        }
        internal void Start() {
            try {
                if(Directory.Exists(baked)) {
                    CheckPath(baked);
                    Baked=Directory.EnumerateFiles(baked,"pose-*.bin").Select(Path.GetFileNameWithoutExtension)
                        .Where(name=>Regex.IsMatch(name,@"^pose-[a-f0-9]{64}$")).Take(1024).ToArray();
                }
            } catch(Exception e) {log("Offline poses "+e.Message);}
            // Watch first so changes during the initial scan aren't lost.
            try {
                EnsureFolder(assets);
                foreach(var kind in Folders.Keys)
                    try {Folder(kind);} catch(Exception e) {log("Asset folder "+kind+" "+e.Message);}
                watcher=new FileSystemWatcher(assets) {
                    IncludeSubdirectories=true, InternalBufferSize=32768,
                    NotifyFilter=NotifyFilters.FileName|NotifyFilters.DirectoryName|NotifyFilters.Size|NotifyFilters.LastWrite
                };
                watcher.Created+=Changed;
                watcher.Changed+=Changed;
                watcher.Deleted+=Changed;
                watcher.Renamed+=(s,e)=>{Schedule(e.OldName);Schedule(e.Name);};
                watcher.Error+=(s,e)=>Schedule(null);
                watcher.EnableRaisingEvents=true;
            } catch(Exception e) {log("Asset watcher "+e.Message);}
            Refresh();
        }
        void Changed(object sender,FileSystemEventArgs e) {Schedule(e.Name);}
        void Schedule(string name) {
            lock(sync) {
                if(disposed) return;
                var path=(name??"").Split(Path.DirectorySeparatorChar);
                if(name==null || (path.Length==1 && Folders.Values.Contains(path[0],Same))) full=true;
                else if(Folders.Values.Contains(path[0],Same)) dirty.Add(Path.Combine(path[0],path[1]));
                else return;
                retries=0;
                due=DateTime.UtcNow.AddMilliseconds(650);
            }
        }
        // Checked by the existing UI timer; an idle library does no filesystem work.
        internal bool Pending {get {lock(sync) return DateTime.UtcNow>=due;}}

        internal bool Refresh() {
            lock(scanLock) return Scan();
        }
        bool Scan() {
            bool all;
            HashSet<string> paths;
            lock(sync) {
                all=full;
                paths=new HashSet<string>(dirty,Same);
                dirty.Clear();
                full=false;
                due=DateTime.MaxValue;
            }
            var previous=index;
            var next=new Dictionary<string,Source>(previous);
            if(all) {
                foreach(var kind in Folders.Keys) {
                    try {
                        var folder=Folder(kind);
                        var seen=new HashSet<string>(Directory.EnumerateDirectories(folder),Same);
                        foreach(var path in seen) paths.Add(Path.Combine(Folders[kind],Path.GetFileName(path)));
                        foreach(var entry in previous.Values.Where(v=>v.item.kind==kind && !seen.Contains(v.path)))
                            next.Remove(entry.item.id);
                    } catch(Exception e) {log("Asset folder "+kind+" "+e.Message);}
                }
            }
            foreach(var relative in paths) {
                var folder=Path.GetDirectoryName(relative);
                var kind=Folders.FirstOrDefault(pair=>Same.Equals(pair.Value,folder)).Key;
                if(kind==null) continue;
                var id=kind+"-"+Digest(Path.GetFileName(relative).ToUpperInvariant());
                var path=Path.Combine(assets,relative);
                try {
                    CheckPath(assets);
                    CheckPath(Path.GetDirectoryName(path));
                    var source=Directory.Exists(path)?Inspect(kind,id,path):null;
                    if(source!=null) next[id]=source;
                    else next.Remove(id);
                } catch(FileNotFoundException) {next.Remove(id);}
                  catch(DirectoryNotFoundException) {next.Remove(id);}
                  catch(Exception e) {
                    // A copy may have stopped writing temporarily, or still hold an exclusive handle.
                    // Keep the last good record during the retry window.
                    lock(sync) {
                        if(retries<3) {
                            dirty.Add(relative);
                            due=DateTime.UtcNow.AddSeconds(1+retries);
                        } else {
                            next.Remove(id);
                            log("Asset "+relative+" "+e.Message);
                        }
                    }
                }
            }
            lock(sync) {if(dirty.Count!=0) retries++;}
            index=next;
            Catalog=next.Values.Select(s=>s.item).OrderBy(i=>i.kind).ThenBy(i=>i.name,Same).ThenBy(i=>i.id).ToArray();
            return next.Count!=previous.Count || next.Any(k=>!previous.ContainsKey(k.Key) || previous[k.Key].item.revision!=k.Value.item.revision);
        }

        static string Digest(string value) {
            using(var sha=SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value)),0,12).Replace("-","").ToLowerInvariant();
        }
        static string Ext(string name) {return Path.GetExtension(name).TrimStart('.').ToLowerInvariant();}
        static bool Primary(string kind,string path) {
            var ext=Ext(path);
            if(kind=="scene" && ext=="json") return Same.Equals(Path.GetFileName(path),"scene.json");
            return Formats[kind].Contains(ext);
        }
        static bool Manifest(string kind,string path) {
            return kind=="motion" && Same.Equals(Path.GetFileName(path),"motion.json");
        }
        static int Priority(string kind,string path) {
            if(kind=="model") {
                if(Regex.IsMatch(path,@"vrm[ _-]*1(\.0)?\.vrm$",RegexOptions.IgnoreCase)) return -2;
                if(Same.Equals(Path.GetFileName(path),"HBS Hatsune Miku V6.pmx")) return -1;
            }
            if(kind=="preset" && Same.Equals(Path.GetFileName(path),"preset.json")) return Same.Equals(path,"preset.json")?-2:-1;
            if(kind=="motion" && Regex.IsMatch(Path.GetFileName(path),
                @"face|facial|lip|eyes|blink|camera|light|表情|口型|眼神|视线|相机|镜头|灯光|カメラ|リップ|目線",RegexOptions.IgnoreCase)) return 10;
            return Array.IndexOf(Formats[kind],Ext(path));
        }
        static bool Ignored(string path) {
            return path.Split('/').Any(p=>p.StartsWith("._") || Same.Equals(p,"__MACOSX"));
        }
        static void Limit(long bytes,int count) {
            if(bytes<0 || bytes>MaxBytes || count>MaxFiles) throw new InvalidDataException("素材包超过 192 MB 或 4096 个文件");
        }
        static IEnumerable<string> Files(string kind,string folder,bool importing,int depth) {
            if(depth>32) throw new InvalidDataException("素材目录过深");
            CheckPath(folder);
            foreach(var path in Directory.EnumerateFileSystemEntries(folder)) {
                CheckPath(path);
                if(Ignored(Path.GetFileName(path))) continue;
                if(Directory.Exists(path)) {
                    foreach(var file in Files(kind,path,importing,depth+1)) yield return file;
                } else if(Primary(kind,path) || Manifest(kind,path) ||
                    ((kind=="model" || kind=="scene") && Textures.Contains(Ext(path))) ||
                    (importing && (Ext(path)=="txt" || Ext(path)=="md"))) yield return path;
            }
        }
        static Source Inspect(string kind,string id,string path,bool importing=false) {
            var name=Path.GetFileName(path);
            var stamp=new StringBuilder(name);
            var files=new List<string>();
            long total=0;
            var candidates=Files(kind,path,importing,0).Take(MaxFiles+1).OrderBy(p=>p,Same).ToArray();
            Limit(0,candidates.Length);
            foreach(var file in candidates) {
                var info=new FileInfo(file);
                if(info.Length==0) continue;
                var relative=file.Substring(path.Length+1).Replace('\\','/');
                stamp.Append('\n').Append(relative).Append(':').Append(info.Length)
                    .Append('.').Append(info.LastWriteTimeUtc.Ticks).Append('.').Append(info.CreationTimeUtc.Ticks);
                files.Add(relative);
                total+=info.Length;
                Limit(total,files.Count);
            }
            var entries=files.Where(f=>Primary(kind,f)).OrderBy(f=>Priority(kind,f)).ToList();
            if(entries.Count==0) return null;
            entries.AddRange(files.Where(f=>Manifest(kind,f)));
            // Put the primary file first in the in-memory ZIP, too.
            files.Remove(entries[0]);
            files.Insert(0,entries[0]);
            return new Source {path=path,size=(int)total,files=files.ToArray(),item=new CatalogItem {
                id=id,kind=kind,name=name,file=name+".zip",ext=Ext(entries[0]),
                revision=Digest(stamp.ToString()),entries=entries.ToArray()
            }};
        }

        // BY_HANDLE_FILE_INFORMATION.nNumberOfLinks. Reparse points are checked
        // separately because directory junctions are resolved before opening a file.
        [StructLayout(LayoutKind.Explicit,Size=52)]
        struct FileMetadata { [FieldOffset(40)] public uint links; }
        [DllImport("kernel32.dll")]
        static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileMetadata info);

        static FileStream ReadFile(Source source,string name) {
            var path=source.path;
            CheckPath(path);
            foreach(var part in name.Split('/')) {
                path=Path.Combine(path,part);
                CheckPath(path);
            }
            var input=File.OpenRead(path);
            try {
                FileMetadata info;
                if(!GetFileInformationByHandle(input.SafeFileHandle,out info) || info.links!=1)
                    throw new InvalidDataException("无法验证常规文件，或文件含硬链接");
                Limit(input.Length,1);
                return input;
            } catch {input.Dispose();throw;}
        }

        internal Stream Open(string id) {
            if(Baked.Contains(id)) return ReadFile(new Source{path=baked},id+".bin");
            Source source;
            bool palette=id=="hbs-v6.glb";
            if(palette) {
                source=index.Values.FirstOrDefault(s=>s.item.kind=="model" && s.item.ext=="glb" &&
                    Same.Equals(Path.GetFileName(s.item.entries[0]),id));
                if(source==null) throw new FileNotFoundException();
            } else if(!index.TryGetValue(id,out source)) throw new FileNotFoundException();
            CheckPath(assets);
            CheckPath(Path.GetDirectoryName(source.path));
            var current=Inspect(source.item.kind,source.item.id,source.path);
            if(current==null || current.item.revision!=source.item.revision) throw new IOException("素材已更新");
            if(palette) return ReadFile(source,source.item.entries[0]);
            return Pack(source);
        }
        static Stream Pack(Source source) {
            // No extraction or persistent cache. Textures are already compressed.
            var output=new MemoryStream(source.size+source.size/1000+source.files.Length*256+1024);
            try {
                using(var zip=new ZipArchive(output,ZipArchiveMode.Create,true,Encoding.UTF8)) {
                    long total=0;
                    foreach(var name in source.files) {
                        using(var input=ReadFile(source,name)) {
                            total+=input.Length;
                            Limit(total,1);
                            using(var target=zip.CreateEntry(name,CompressionLevel.NoCompression).Open()) input.CopyTo(target);
                        }
                    }
                }
                Limit(output.Length,1);
                output.Position=0;
                return output;
            } catch {output.Dispose();throw;}
        }
        static bool Within(string path,string parent) {
            return Same.Equals(path,parent) || path.StartsWith(parent+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);
        }
        internal string ImportFolder(string kind,string selected) {
            if(!Folders.ContainsKey(kind)) throw new ArgumentException("未知素材类别");
            var folder=new DirectoryInfo(selected);
            var path=folder.FullName.TrimEnd('\\','/');
            if(folder.Parent==null || Within(path,assets) || Within(assets,path))
                throw new InvalidDataException("请选择素材库外的单个素材文件夹");
            for(var p=folder;p!=null;p=p.Parent) CheckPath(p.FullName);
            var source=Inspect(kind,"",path,true);
            if(source==null) throw new InvalidDataException("目录中没有可用的 "+String.Join("、",Formats[kind])+" 文件");
            if(kind=="preset") {
                using(var input=ReadFile(source,source.item.entries[0]))
                using(var reader=new StreamReader(input)) {
                    if(input.Length>65536) throw new InvalidDataException("方案文件超过 64 KB");
                    Profile(reader.ReadToEnd());
                }
            }
            return Install(kind,source.item.name,stage=>{
                long total=0;
                foreach(var name in source.files) {
                    using(var input=ReadFile(source,name)) {
                        total+=input.Length;
                        Limit(total,1);
                        var target=Path.GetFullPath(Path.Combine(stage,name));
                        if(!Within(target,stage)) throw new InvalidDataException("无效的素材路径");
                        EnsureFolder(Path.GetDirectoryName(target));
                        using(var output=new FileStream(target,FileMode.CreateNew,FileAccess.Write)) input.CopyTo(output);
                    }
                }
            });
        }
        // Validate older presets on import, but only serialize appearance controls on save.
        static string Profile(string value) {
            var json=new JavaScriptSerializer {MaxJsonLength=65536,RecursionLimit=3};
            try {
                var profile=json.DeserializeObject(value) as Dictionary<string,object>;
                object version,background,style;
                if(profile==null || !profile.TryGetValue("version",out version) ||
                    !(Object.Equals(version,1) || Object.Equals(version,2))) throw new ArgumentException();
                if(Object.Equals(version,1) && profile.TryGetValue("background",out background)) {
                    if(!new[]{"gallery","stage","plain"}.Contains(background as string)) throw new ArgumentException();
                    profile.Remove("background");
                }
                var controls=new[]{"hair","face","eyes","outline","exposure","warmth","rim"};
                if(profile.Count!=controls.Length+2 || !profile.TryGetValue("style",out style) ||
                    !new[]{"cel","pbr"}.Contains(style as string)) throw new ArgumentException();
                foreach(var key in controls) {
                    object number;
                    if(!profile.TryGetValue(key,out number) || !(number is int) || (int)number<0 || (int)number>100)
                        throw new ArgumentException();
                }
                profile["version"]=2;
                return json.Serialize(profile);
            } catch(Exception e) {
                throw new InvalidDataException("请选择有效的 EyeCatch 第 1 版或第 2 版渲染方案",e);
            }
        }
        internal string SavePreset(string value) {
            var profile=Profile(value);
            return Install("preset","我的方案",stage=>File.WriteAllText(Path.Combine(stage,"preset.json"),profile,new UTF8Encoding(false)));
        }
        // Stage outside the four watched categories. A same-volume rename publishes
        // the whole package in one step and never merges it with an existing folder.
        string Install(string kind,string name,Action<string> populate) {
            var category=Folder(kind);
            var stage=Path.Combine(assets,".import-"+Guid.NewGuid().ToString("N"));
            EnsureFolder(stage);
            try {
                populate(stage);
                CheckPath(assets);
                CheckPath(category);
                for(int n=1;;n++) {
                    var actual=n==1?name:name+" ("+n+")";
                    var target=Path.GetFullPath(Path.Combine(category,actual));
                    if(!Same.Equals(Path.GetDirectoryName(target),category)) throw new InvalidDataException("无效的目录名称");
                    if(Directory.Exists(target) || File.Exists(target)) continue;
                    Directory.Move(stage,target);
                    Schedule(Path.Combine(Folders[kind],actual));
                    return actual;
                }
            } catch {
                if(Directory.Exists(stage) && Same.Equals(Path.GetDirectoryName(Path.GetFullPath(stage)),assets)) {
                    CheckPath(assets);
                    CheckPath(stage);
                    Directory.Delete(stage,true);
                }
                throw;
            }
        }
        public void Dispose() {
            lock(sync) disposed=true;
            if(watcher!=null) watcher.Dispose();
        }
    }
}
