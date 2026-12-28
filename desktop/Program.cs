using System;
using System.IO;
using System.Linq;
using System.Globalization;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly:System.Reflection.AssemblyTitle("EyeCatch")]
[assembly:System.Reflection.AssemblyDescription("EyeCatch 裸眼 3D 工作台")]
[assembly:System.Reflection.AssemblyVersion("1.0.0.0")]
[assembly:System.Reflection.AssemblyFileVersion("1.0.0.0")]
[assembly:System.Reflection.AssemblyInformationalVersion("1.0.0")]
namespace EyeCatch {
    static class Program {
        internal static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
        internal static readonly string Data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"EyeCatch");
        internal static readonly string LogPath=Path.Combine(Data,"desktop.log");
        internal static void Log(string line) {
            try {
                Directory.CreateDirectory(Data);
                if(File.Exists(LogPath) && new FileInfo(LogPath).Length>300000) File.WriteAllText(LogPath,"");
                File.AppendAllText(LogPath,DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + line + Environment.NewLine);
            } catch(IOException) {} catch(UnauthorizedAccessException) {}
        }
        [STAThread] static void Main(string[] args) {
            bool first;
            using(var mutex=new Mutex(true,@"Local\EyeCatch.Wallpaper.1",out first))
            using(var show=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\EyeCatch.Wallpaper.Show"))
            using(var stop=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\EyeCatch.Wallpaper.Stop")) {
                if (args.Contains("--exit")) { if(!first) stop.Set(); return; }
                if(!first) { if(!args.Contains("--background")) { Program.Log("Activate existing instance");show.Set(); } return; }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.ThreadException+=delegate(object sender,ThreadExceptionEventArgs e){Log("UI: "+e.Exception);};
                try {
                    Log("Starting "+Application.ProductVersion);
                    if(!File.Exists(Path.Combine(Root,"web","wallpaper.html"))) throw new FileNotFoundException("请保留程序旁的 web 文件夹和 WebView2 组件。");
                    CoreWebView2Environment.GetAvailableBrowserVersionString();
                    bool background=args.Contains("--background");
                    using(var context=new WallpaperApp(show,stop,!background,!background && !args.Contains("--wallpaper")))
                        Application.Run(context);
                } catch(Exception e) {
                    Log(e.ToString());
                    MessageBox.Show("EyeCatch 启动失败。\n"+e.Message+"\n请确认已安装 Microsoft Edge WebView2 运行时。","EyeCatch",MessageBoxButtons.OK,MessageBoxIcon.Warning);
                }
            }
        }
    }

    sealed class WallpaperApp : ApplicationContext {
        const string Origin="https://eyecatch.example";
        const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
        readonly JavaScriptSerializer json=new JavaScriptSerializer {MaxJsonLength=16*1024*1024};
        readonly EventWaitHandle showEvent,exitEvent;
        bool studio, switching;
        object resume;
        readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer { Interval=450 };
        readonly ToolStripMenuItem play=new ToolStripMenuItem("暂停壁纸");
        readonly ToolStripMenuItem startup=new ToolStripMenuItem("登录时启动");
        readonly NotifyIcon tray;
        readonly Icon icon;
        readonly AssetLibrary library=new AssetLibrary(Program.Root,Program.Log);
        readonly SemaphoreSlim transfer=new SemaphoreSlim(1,1);
        int generation;
        bool scanning,adding;
        CoreWebView2Environment env;
        Form controls;
        PaperForm paper;
        WebView2 dash,wall;
        Desktop.Host host;
        Display[] displays;
        string single="", problem="";
        Rectangle target;
        bool closing, starting,showControl,paused,locked,sleep,smart=true,blocked,allowCamera,alive,wallReady,dashReady;
        int ticks, retries,errors;
        volatile bool changed;

        public WallpaperApp(EventWaitHandle show,EventWaitHandle exit,bool visible,bool studioMode) {
            studio=studioMode;
            showEvent=show; exitEvent=exit; showControl=visible;
            icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var menu=new ContextMenuStrip();
            var open=menu.Items.Add("打开 EyeCatch",null,delegate{Open();});
            open.Font=new Font(menu.Font,FontStyle.Bold);
            menu.Items.Add(play);
            play.Click+=delegate { SetPaused(!paused); };
            menu.Items.Add("重新连接桌面",null,delegate { changed=true; retries=0; if(!alive) Restart(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(startup);
            startup.Click+=delegate{SetStartup(!AutoStart());};
            menu.Items.Add("退出并恢复桌面",null,delegate{Quit();});
            menu.Opening+=delegate { startup.Checked=AutoStart(); };
            tray=new NotifyIcon{Icon=icon,Text="EyeCatch · 正在启动",Visible=!studio,ContextMenuStrip=menu};
            tray.DoubleClick+=delegate{Open();};
            displays=Display.Read();
            SystemEvents.DisplaySettingsChanged+=DisplaysChanged;
            SystemEvents.SessionSwitch+=Session;
            SystemEvents.PowerModeChanged+=Power;
            timer.Tick+=Tick;
            timer.Start();
            // Initialize the message loop before awaiting WebView2 COM callbacks.
            Application.Idle+=Start;
        }

        async void RefreshLibrary() {
            scanning=true;
            try {
                if(await Task.Run(()=>library.Refresh()) && !closing) State();
            } catch(Exception e) {Program.Log("Asset scan "+e.Message);}
            finally {scanning=false;}
        }
        async void AddAsset(bool save,string kind,string value) {
            if(closing || adding) return;
            adding=true;
            try {
                string selected=null;
                if(!save) {
                    using(var picker=new FolderBrowserDialog {Description="选择要复制到素材库的文件夹",ShowNewFolderButton=false}) {
                        if(picker.ShowDialog(controls)!=DialogResult.OK) return;
                        selected=picker.SelectedPath;
                    }
                }
                string name=await Task.Run(()=>{
                    var result=save?library.SavePreset(value):library.ImportFolder(kind,selected);
                    library.Refresh();
                    return result;
                });
                if(closing) return;
                State();
                Send(dash,new {type="notice",message=(save?"已保存":"已导入")+"「"+name+"」"});
            } catch(Exception e) {
                Program.Log("Add asset "+e.Message);
                string message=e is InvalidDataException?e.Message:"请检查文件夹权限、文件占用和可用空间";
                Send(dash,new {type="notice",message=(save?"保存失败，":"导入失败，")+message});
            } finally {adding=false;}
        }

        async void Start(object sender,EventArgs e) {
            Application.Idle-=Start;
            try {
                var options=new CoreWebView2EnvironmentOptions("--disable-backgrounding-occluded-windows --disable-features=CalculateNativeWinOcclusion");
                var scan=Task.Run(()=>library.Start());
                var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Program.Data,"WebView"),options);
                await scan;
                if(closing) return;
                env=environment;
                Program.Log("WebView2 "+env.BrowserVersionString);
                if(showControl) Open();
                if(!studio) Restart();
            } catch(Exception ex) { Fail("无法初始化 WebView2",ex); }
        }
        void Fail(string title,Exception ex) {
            Program.Log(title+" "+ex);
            problem=title+"。"+ex.Message;
            if(studio) {
                if(!closing) MessageBox.Show(problem,"EyeCatch",MessageBoxButtons.OK,MessageBoxIcon.Warning);
                if(!dashReady) Quit();
                return;
            }
            tray.Text="EyeCatch · 需要检查";
            if(errors++<2) tray.ShowBalloonTip(5500,"EyeCatch",problem,ToolTipIcon.Warning);
            State();
        }
        void Send(WebView2 web,object obj) {
            if(closing || web==null || web.IsDisposed || web.CoreWebView2==null) return;
            try {web.CoreWebView2.PostWebMessageAsJson(obj as string ?? json.Serialize(obj));}
            catch(InvalidOperationException) {}
        }
        void State() {
            var state=new {type="host",studio=studio,canWallpaper=true,resume=resume,displays=displays,paused=paused,blocked=blocked,
                active=alive,opened=dashReady && controls!=null && controls.Visible && controls.WindowState!=FormWindowState.Minimized,
                startup=!studio && AutoStart(),problem=problem,hbs=false,vrm=false,dance=false,catalog=library.Catalog,baked=library.Baked};
            if(!dashReady && !wallReady) return;
            var message=json.Serialize(state);
            if(dashReady) Send(dash,message);
            if(wallReady) Send(wall,message);
        }
        void SetPaused(bool value) {
            paused=value;
            play.Text=paused?"继续播放":"暂停壁纸";
            UpdateTray();
            State();
        }
        void UpdateTray() {
            tray.Text="EyeCatch · "+(paused || blocked ? "已暂停" : displays.Length+" 块屏幕");
        }
        bool AutoStart() {
            try {
                var value=Registry.GetValue(@"HKEY_CURRENT_USER\"+RunKey,"EyeCatch",null) as string;
                return value=="\""+Application.ExecutablePath+"\" --background";
            } catch { return false; }
        }
        void SetStartup(bool enabled) {
            try {
                using(var key=Registry.CurrentUser.CreateSubKey(RunKey)) {
                    if(enabled) key.SetValue("EyeCatch","\""+Application.ExecutablePath+"\" --background",RegistryValueKind.String);
                    else if(AutoStart()) key.DeleteValue("EyeCatch",false);
                }
                State();
            } catch(Exception e) { Fail("无法更改登录启动项",e); }
        }
        static bool Trusted(string url) { return url!=null && url.StartsWith(Origin+"/",StringComparison.OrdinalIgnoreCase); }

        async Task Init(WebView2 view,bool desktop) {
            await view.EnsureCoreWebView2Async(env);
            if(closing || view.IsDisposed) return;
            var core=view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.IsMuted=true;
            core.SetVirtualHostNameToFolderMapping("eyecatch.example",Path.Combine(Program.Root,"web"),CoreWebView2HostResourceAccessKind.Deny);
            string page=Origin+(desktop?"/wallpaper.html":studio?"/desktop.html?studio":"/desktop.html");
            core.NavigationStarting+=(s,e)=>{ e.Cancel=e.Uri!=page; };
            core.NewWindowRequested+=(s,e)=>{ e.Handled=true; };
            core.PermissionRequested+=(s,e)=>{
                bool ok=(desktop || studio) && allowCamera && Trusted(e.Uri) && e.PermissionKind==CoreWebView2PermissionKind.Camera;
                e.SavesInProfile=false;
                e.State=ok?CoreWebView2PermissionState.Allow:CoreWebView2PermissionState.Deny;
            };
            core.ProcessFailed+=(s,e)=>{
                if(closing || view.IsDisposed) return;
                Program.Log("Process failed "+e.ProcessFailedKind);
                if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited) {
                    if(desktop || studio) generation++;
                    if(desktop) {wallReady=false; alive=false; allowCamera=false;}
                    else {dashReady=false;if(studio) allowCamera=false;}
                    if(++errors<5) core.Reload();
                }
            };
            core.WebMessageReceived+=(s,e)=>{
                if(e.Source!=page || closing || view.IsDisposed) return;
                try { Receive(e.WebMessageAsJson,desktop); }
                catch(Exception ex) { Program.Log("Bridge "+ex.Message); }
            };
            core.Navigate(page);
        }

        // Shared buffers stay owned by the UI thread. Only disk I/O and raw
        // memory copies run on the worker, never WebView2 calls.
        static void Copy(Stream input,IntPtr address,int length) {
            if(address==IntPtr.Zero) throw new InvalidOperationException("共享缓冲区不可用");
            var chunk=new byte[65536];
            int offset=0;
            while(offset<length) {
                int count=input.Read(chunk,0,Math.Min(length-offset,chunk.Length));
                if(count==0) throw new EndOfStreamException();
                Marshal.Copy(chunk,0,IntPtr.Add(address,offset),count);
                offset+=count;
            }
        }
        async void ModelBuffer(string name,string serial) {
            var destination=studio?dash:wall;
            var version=generation;
            await transfer.WaitAsync();
            try {
                if(closing || version!=generation) return;
                using(var input=await Task.Run(()=>library.Open(name))) {
                    if(closing || version!=generation) return;
                    int length=checked((int)input.Length);
                    using(var shared=env.CreateSharedBuffer((ulong)length)) {
                        var address=shared.Buffer;
                        await Task.Run(()=>Copy(input,address,length));
                        if(closing || version!=generation) return;
                        destination.CoreWebView2.PostSharedBufferToScript(shared,CoreWebView2SharedBufferAccess.ReadOnly,json.Serialize(new {serial=serial}));
                    }
                }
            } catch(Exception e) {
                Program.Log("Model buffer "+e.Message);
                if(!closing && version==generation) Send(destination,new {type="missing",serial=serial});
            } finally {transfer.Release();}
        }
        static string Field(Dictionary<string,object> d,string key) {
            return d.ContainsKey(key)?Convert.ToString(d[key],CultureInfo.InvariantCulture):"";
        }
        static double Milliseconds(Dictionary<string,object> d,string name) {
            double value;
            return double.TryParse(Field(d,name),NumberStyles.Float,CultureInfo.InvariantCulture,out value)
                && value>=0 && value<double.MaxValue ? value : 0;
        }
        void Detach() {
            generation++;
            if(paper!=null) paper.Dispose();
            if(host!=null && host.Valid) Desktop.InvalidateRect(host.parent,IntPtr.Zero,true);
            paper=null;wall=null;host=null;
        }
        // Always dispose the old renderer before the new one opens its camera.
        // The dashboard reload keeps the window, origin and private asset store.
        void SwitchOutput(Dictionary<string,object> state) {
            if(switching || closing || !dashReady || controls==null) return;
            switching=true;
            generation++;
            bool toStudio=!studio;
            controls.BeginInvoke(new Action(delegate {
                if(closing) return;
                if(state!=null) {
                    string view=Field(state,"view");
                    allowCamera=allowCamera && view=="camera";
                    paused=Field(state,"paused")=="True";
                    resume=new {time=Milliseconds(state,"time"),elapsed=Milliseconds(state,"elapsed"),
                        playing=Field(state,"playing")=="True",view=allowCamera?"camera":view=="fixed"?"fixed":"auto"};
                } else {
                    resume=null;allowCamera=false;
                }
                dashReady=wallReady=alive=blocked=false;
                if(toStudio) Detach();
                studio=toStudio;
                problem=single="";
                retries=errors=0;
                controls.Text=studio?"EyeCatch  ·  裸眼 3D 工作台":"EyeCatch  ·  动态壁纸";
                play.Text=paused?"继续播放":"暂停壁纸";
                tray.Visible=!studio;
                UpdateTray();
                Program.Log("Output "+(studio?"studio":"wallpaper"));
                dash.CoreWebView2.Reload();
            }));
        }
        void Receive(string raw,bool desktop) {
            if(raw.Length>1500000) return;
            // Preview frames are already JSON. Forward the WebP payload intact
            // without allocating a second pair of base64 strings just to route it.
            if(desktop && !studio && !switching && raw.StartsWith("{\"type\":\"preview\",",StringComparison.Ordinal)) {
                if(dashReady) Send(dash,raw);
                return;
            }
            var d=json.Deserialize<Dictionary<string,object>>(raw);
            var kind=Field(d,"type");
            if(kind=="ready") {
                if(studio && resume==null) allowCamera=false;
                if(desktop) wallReady=true; else dashReady=true;
                State();
                if(!desktop && switching) {
                    switching=false;
                    if(!studio) controls.BeginInvoke(new Action(Restart));
                }
                return;
            }
            if(switching) return;
            if(!desktop && (kind=="importFolder" || kind=="savePreset")) {
                // Show modal UI only after the current WebView2 callback has returned.
                controls.BeginInvoke(new Action(()=>AddAsset(kind=="savePreset",Field(d,"kind"),Field(d,"value"))));
                return;
            }
            if(kind=="openFolder" && !desktop) {
                try {
                    var folder=library.Folder(Field(d,"kind"));
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(folder){UseShellExecute=true});
                } catch(Exception e) {
                    Program.Log("Asset folder "+e.Message);
                    Send(dash,new {type="notice",message="无法打开素材目录，请检查程序目录的读写权限。"});
                }
                return;
            }
            if(kind=="output" && desktop!=studio && Field(d,"target")==(studio?"wallpaper":"studio")) {
                SwitchOutput(d);
                return;
            }
            // Only a renderer can transfer playback and camera state. If it
            // failed to start, the controller can still remove the wallpaper.
            if(kind=="returnStudio" && !desktop && !studio) {SwitchOutput(null);return;}
            if(studio) {
                switch(kind) {
                    case "model": ModelBuffer(Field(d,"name"),Field(d,"serial"));break;
                    case "change":
                        if(Field(d,"key")=="view") allowCamera=Field(d,"value")=="camera";
                        break;
                    case "drawn":
                        resume=null;
                        alive=true;
                        Program.Log("Studio rendered "+Field(d,"size")+" | "+Field(d,"scene")+" | "+json.Serialize(displays));
                        break;
                    case "notice":
                    case "failure": Program.Log("Studio "+kind+" "+Field(d,"message"));break;
                }
                return;
            }
            if(desktop) {
                switch(kind) {
                    case "model": ModelBuffer(Field(d,"name"),Field(d,"serial"));break;
                    case "arrange":
                        single=Field(d,"single");
                        smart=Field(d,"smart")=="True";
                        Arrange();
                        break;
                    case "drawn":
                        if(host==null || !host.Valid) {changed=true;return;}
                        if(!paper.Visible) paper.Show();
                        if(!Desktop.IsWindowVisible(paper.Handle)) Desktop.ShowWindow(paper.Handle,4);
                        host.Place(paper.Handle,target);
                        alive=true; problem=""; retries=0; resume=null;
                        UpdateTray();
                        Program.Log("Rendered "+Field(d,"size")+" | "+Field(d,"scene")+" | parent="+Desktop.ClassOf(Desktop.GetParent(paper.Handle))+
                            " bounds="+Desktop.Bounds(paper.Handle)+" behindIcons="+host.Positioned(paper.Handle,target)+
                            " visible="+Desktop.IsWindowVisible(wall.Handle));
                        State();
                        break;
                    case "failure": Fail("壁纸渲染失败",new Exception(Field(d,"message"))); break;
                    case "notice":
                        Program.Log("Notice "+Field(d,"message"));
                        if(dashReady) Send(dash,raw);
                        break;
                    case "status":
                    case "preview":
                    case "progress":
                        if(dashReady) Send(dash,raw);
                        break;
                }
                return;
            }
            switch(kind) {
                case "hide": controls.Hide(); break;
                case "exit": controls.BeginInvoke(new Action(Quit)); break;
                case "pause": SetPaused(!paused); break;
                case "startup": SetStartup(Field(d,"value")=="True"); break;
                case "restart": controls.BeginInvoke(new Action(Restart)); break;
                case "change":
                    if(Field(d,"key")=="view") allowCamera=Field(d,"value")=="camera";
                    if(wallReady) Send(wall,raw);
                    break;
            }
        }
        void Arrange() {
            if(paper==null || paper.IsDisposed || host==null) return;
            var selected=displays.FirstOrDefault(d=>d.id==single);
            target=selected==null ? Display.Union(displays):selected.Bounds();
            host.Place(paper.Handle,target);
        }
        async void Restart() {
            if(studio || switching || starting || closing || env==null) return;
            starting=true;
            try {
                alive=wallReady=false;
                if(resume==null) allowCamera=false;
                Detach();
                host=Desktop.FindHost();
                if(host==null) throw new InvalidOperationException("等待资源管理器创建图标层");
                target=Display.Union(displays);
                Program.Log("Displays "+json.Serialize(displays)+" host="+Desktop.ClassOf(host.parent)+" icons="+(host.icons!=IntPtr.Zero));
                paper=new PaperForm(target);
                wall=new WebView2 {Dock=DockStyle.Fill,TabStop=false,DefaultBackgroundColor=paper.BackColor};
                paper.Controls.Add(wall);
                Arrange();
                // Initializing a hidden control is supported. Only show it after a real scene is ready.
                await Init(wall,true);
            } catch(Exception ex) { if(!closing && !studio && !switching) {Fail("无法载入桌面",ex);retries++;} }
            finally {starting=false;}
        }
        void Present() {
            controls.Show();
            if(controls.WindowState==FormWindowState.Minimized) controls.WindowState=FormWindowState.Normal;
            // STARTF_USESHOWWINDOW can swallow the first Show after a hidden launch.
            if(!Desktop.IsWindowVisible(controls.Handle)) Desktop.ShowWindow(controls.Handle,5);
            controls.Activate();
            Program.Log("Control window visible="+Desktop.IsWindowVisible(controls.Handle));
            State();
        }
        async void Open() {
            showControl=true;
            if(closing || env==null) return;
            if(controls!=null && !controls.IsDisposed) {
                Present();
                return;
            }
            try {
                var area=Screen.PrimaryScreen.WorkingArea;
                float zoom;
                using(var graphics=Graphics.FromHwnd(IntPtr.Zero)) zoom=graphics.DpiX/96f;
                controls=new Form {Text=studio?"EyeCatch  ·  裸眼 3D 工作台":"EyeCatch  ·  动态壁纸",Icon=icon,BackColor=Color.FromArgb(247,248,251),
                    AutoScaleMode=AutoScaleMode.None,StartPosition=FormStartPosition.CenterScreen,
                    MinimumSize=new Size(Math.Min(area.Width,(int)(480*zoom)),Math.Min(area.Height,(int)(490*zoom))),
                    ClientSize=new Size(Math.Min(area.Width-60,(int)((studio?1150:978)*zoom)),Math.Min(area.Height-(int)(70*zoom),(int)((studio?740:660)*zoom)))};
                controls.FormClosing+=(s,e)=>{
                    if(!studio && !closing && e.CloseReason==CloseReason.UserClosing){e.Cancel=true;controls.Hide();}
                };
                controls.FormClosed+=delegate{if(studio && !closing) {closing=true;timer.Stop();Program.Log("Studio exit");ExitThread();}};
                controls.VisibleChanged+=(s,e)=>State();
                bool minimized=false;
                controls.Resize+=(s,e)=>{
                    bool current=controls.WindowState==FormWindowState.Minimized;
                    if(current!=minimized) {minimized=current;State();}
                };
                dash=new WebView2 { Dock=DockStyle.Fill,DefaultBackgroundColor=controls.BackColor };
                controls.Controls.Add(dash);
                Present();
                await Init(dash,false);
            } catch(Exception e) { Fail("无法启动控制面板",e); }
        }
        void DisplaysChanged(object s,EventArgs e) { changed=true; }
        void Session(object s,SessionSwitchEventArgs e) {
            if(e.Reason==SessionSwitchReason.SessionLock) locked=true;
            if(e.Reason==SessionSwitchReason.SessionUnlock) {locked=false;changed=true;}
        }
        void Power(object s,PowerModeChangedEventArgs e) {
            if(e.Mode==PowerModes.Suspend) sleep=true;
            if(e.Mode==PowerModes.Resume) {sleep=false;changed=true;}
        }
        void Tick(object s,EventArgs e) {
            if(exitEvent.WaitOne(0)) { Quit();return; }
            if(showEvent.WaitOne(0)) Open();
            if(closing || switching || starting || env==null) return;
            if(!adding && !scanning && library.Pending) RefreshLibrary();
            if(studio) {
                if(changed) {changed=false; displays=Display.Read(); State();}
                return;
            }
            bool suspend=locked || sleep || (!paused && smart && Desktop.Fullscreen(displays));
            if(blocked!=suspend) {blocked=suspend;UpdateTray();State();}
            if(++ticks%5!=0 && !changed) return;
            if(paper==null || paper.IsDisposed || host==null || !host.Valid || !Desktop.IsWindow(paper.Handle)) {
                if(retries<4 || ticks%30==0) Restart();
                return;
            }
            try {
                if(changed) {
                    changed=false;
                    displays=Display.Read();
                    Arrange();UpdateTray();State();
                }
                if(alive && !host.Positioned(paper.Handle,target)) { Arrange(); }
            } catch(Exception ex) { Program.Log("Reattach "+ex.Message);host=null; }
        }
        void Quit() {
            if(closing) return;
            closing=true;
            timer.Stop();
            tray.Visible=false;
            if(controls!=null) controls.Dispose();
            Detach();
            Program.Log("Exit");
            ExitThread();
        }
        protected override void Dispose(bool disposing) {
            if(disposing) {
                SystemEvents.DisplaySettingsChanged-=DisplaysChanged;
                SystemEvents.SessionSwitch-=Session;
                SystemEvents.PowerModeChanged-=Power;
                library.Dispose();
                timer.Dispose();tray.Dispose();icon.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
