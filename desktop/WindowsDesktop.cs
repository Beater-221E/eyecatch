using System;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace EyeCatch {
    // Rectangles are in physical desktop pixels. Windows can put a display left
    // or above the primary one, and each monitor can have a different DPI.
    internal sealed class Display {
        public string id;
        public int x, y, w, h, hz;
        public double diagonalMm, dpiScale;
        public bool primary;
        public Rectangle Bounds() { return new Rectangle(x, y, w, h); }
        public static Display[] Read() {
            return Screen.AllScreens.OrderByDescending(s => s.Primary).ThenBy(s => s.Bounds.X).ThenBy(s => s.Bounds.Y)
                .Select(s => new Display {id=s.DeviceName, primary=s.Primary,
                    hz=MonitorInfo.RefreshRate(s.DeviceName),
                    diagonalMm=MonitorInfo.DiagonalMm(s.DeviceName), dpiScale=MonitorInfo.DpiScale(s.Bounds),
                    x=s.Bounds.Left, y=s.Bounds.Top, w=s.Bounds.Width, h=s.Bounds.Height}).ToArray();
        }
        public static Rectangle Union(Display[] all) {
            return all.Select(s => s.Bounds()).Aggregate(Rectangle.Union);
        }
    }

    internal static class Desktop {
        internal static readonly IntPtr Zero = IntPtr.Zero;
        const int Style=-16, Extended=-20, Popup=unchecked((int)0x80000000), Child=0x40000000;
        const int ToolWindow=0x80, NoActivate=0x08000000, Layered=0x80000, NoRedirect=0x00200000;
        const uint NoFocus=0x10, FrameChanged=0x20, NoOwner=0x200;
        [StructLayout(LayoutKind.Sequential)] struct RECT { public int left,top,right,bottom; }
        delegate bool EnumProc(IntPtr hwnd, IntPtr data);
        [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
        [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p,IntPtr a,string cls,string title);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc fn, IntPtr data);
        [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd,int index);
        [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hwnd,int index,int value);
        [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr hwnd,uint key,byte alpha,uint flags);
        [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr hwnd,IntPtr parent);
        [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hwnd,ref Point pt);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after,int x,int y,int w,int h,uint flags);
        [DllImport("user32.dll")] internal static extern IntPtr GetParent(IntPtr hwnd);
        [DllImport("user32.dll")] internal static extern bool IsWindow(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint cmd);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
        [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr hwnd,int mode);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] internal static extern bool InvalidateRect(IntPtr hwnd, IntPtr rect,bool erase);
        [DllImport("user32.dll")] static extern IntPtr GetShellWindow();

        internal static Rectangle Bounds(IntPtr hwnd) {
            RECT r;
            return GetWindowRect(hwnd, out r) ? Rectangle.FromLTRB(r.left,r.top,r.right,r.bottom) : Rectangle.Empty;
        }
        static bool ShellOwned(IntPtr hwnd) {
            uint a,b;
            GetWindowThreadProcessId(GetShellWindow(),out a);
            GetWindowThreadProcessId(hwnd,out b);
            return a!=0 && a==b;
        }
        internal static string ClassOf(IntPtr hwnd) {
            var s = new StringBuilder(128);
            GetClassName(hwnd,s,s.Capacity);
            return s.ToString();
        }
        internal sealed class Host {
            internal IntPtr parent;
            internal IntPtr icons;
            internal bool Valid { get { return IsWindow(parent) && (icons==Zero || GetParent(icons)==parent); } }
            internal bool Positioned(IntPtr child,Rectangle rect) {
                if (!Valid || GetParent(child)!=parent || Bounds(child)!=rect) return false;
                if (icons==Zero) return true;
                // Check that Explorer has not placed a replacement wallpaper over us.
                for (var w=GetWindow(child,3); w!=Zero; w=GetWindow(w,3)) {
                    if (w==icons) return true;
                    if (ClassOf(w)=="WorkerW" && IsWindowVisible(w)) return false;
                }
                return false;
            }
            internal void Place(IntPtr child, Rectangle bounds) {
                if (!Valid) throw new InvalidOperationException("桌面正在重建");
                bool attaching=GetParent(child)!=parent;
                if (attaching) {
                    SetWindowLong(child,Style,(GetWindowLong(child,Style)&~Popup)|Child);
                    int ex=GetWindowLong(child,Extended)|ToolWindow|NoActivate;
                    if (icons!=Zero) ex|=Layered;
                    SetWindowLong(child,Extended,ex);
                    SetParent(child,parent);
                    if (GetParent(child)!=parent) throw new InvalidOperationException("无法附着桌面，请以普通用户运行");
                    if (icons!=Zero) SetLayeredWindowAttributes(child,0,255,2);
                }
                var pt=bounds.Location;
                if (!ScreenToClient(parent,ref pt) || !SetWindowPos(child,icons,pt.X,pt.Y,bounds.Width,bounds.Height,
                    NoFocus|NoOwner|(attaching?FrameChanged:0))) throw new InvalidOperationException("桌面尺寸设置失败");
            }
        }
        internal static Host FindHost() {
            IntPtr p=FindWindow("Progman",null);
            if (p==Zero || !ShellOwned(p)) return null;
            // Explorer's private wallpaper request. Only parent our own window.
            // Do not hide Explorer's windows or replace the system's wallpaper.
            IntPtr ignored;
            SendMessageTimeout(p,0x052C,new IntPtr(0xd),new IntPtr(1),2,900,out ignored);
            var icons=FindWindowEx(p,Zero,"SHELLDLL_DefView",null);
            if (icons!=Zero && ((GetWindowLong(p,Extended)&NoRedirect)!=0 || (GetWindowLong(icons,Extended)&Layered)!=0))
                return new Host {parent=p,icons=icons};
            IntPtr worker=Zero;
            EnumWindows(delegate(IntPtr w,IntPtr data) {
                if (!ShellOwned(w) || FindWindowEx(w,Zero,"SHELLDLL_DefView",null)==Zero) return true;
                IntPtr next=FindWindowEx(Zero,w,"WorkerW",null);
                if (next==Zero || !ShellOwned(next) || FindWindowEx(next,Zero,"SHELLDLL_DefView",null)!=Zero) return true;
                worker=next;
                return false;
            },Zero);
            return worker==Zero ? null : new Host {parent=worker};
        }
        internal static bool Fullscreen(Display[] displays) {
            var w=GetForegroundWindow();
            if (w==Zero || !IsWindowVisible(w) || IsIconic(w)) return false;
            string cls=ClassOf(w);
            if (cls=="Progman" || cls=="WorkerW" || cls=="Shell_TrayWnd" || cls=="Shell_SecondaryTrayWnd" ||
                cls=="MultitaskingViewFrame" || cls=="Windows.UI.Core.CoreWindow") return false;
            var b=Bounds(w);
            return displays.Any(d=>b.Contains(d.Bounds()));
        }
    }

    internal sealed class PaperForm : Form {
        internal PaperForm(Rectangle bounds) {
            AutoScaleMode=AutoScaleMode.None;
            FormBorderStyle=FormBorderStyle.None;
            ShowInTaskbar=false;
            StartPosition=FormStartPosition.Manual;
            Bounds=bounds;
            Text="EyeCatch Wallpaper";
            BackColor=Color.FromArgb(19,26,49);
        }
        protected override bool ShowWithoutActivation {get{return true;}}
        protected override CreateParams CreateParams {
            get {
                var cp=base.CreateParams;
                cp.ExStyle|=0x08000080; // no activation, no Alt+Tab
                return cp;
            }
        }
    }
}
