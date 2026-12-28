using System;
using System.Drawing;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace EyeCatch {
    internal static class MonitorInfo {
        const uint InterfaceName=1, Active=1;
        [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
        struct Device {
            public int size;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string name;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string description;
            public uint flags;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string path;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string key;
        }
        [DllImport("user32.dll",CharSet=CharSet.Unicode)]
        static extern bool EnumDisplayDevices(string adapter,uint index,ref Device device,uint flags);
        // DEVMODEW. Read the current mode of this adapter, never the first supported mode.
        [StructLayout(LayoutKind.Explicit,Size=220)]
        struct Mode {
            [FieldOffset(68)] public ushort size;
            [FieldOffset(184)] public uint frequency;
        }
        [DllImport("user32.dll",CharSet=CharSet.Unicode)]
        static extern bool EnumDisplaySettings(string adapter,int index,ref Mode mode);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point,uint flags);
        [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor,int type,out uint x,out uint y);

        internal static int RefreshRate(string adapter) {
            var mode=new Mode {size=(ushort)Marshal.SizeOf(typeof(Mode))};
            // Windows reports 0 or 1 for an unspecified default rate.
            return EnumDisplaySettings(adapter,-1,ref mode) && mode.frequency>1 && mode.frequency<=2000
                ? (int)mode.frequency : 60;
        }

        internal static double DiagonalMm(string adapter) {
            // Resolve the GDI screen to its currently active PnP instance. There
            // can be several stored entries for the same model or connector.
            double diagonal=0;
            for(uint i=0;;i++) {
                var device=new Device { size=Marshal.SizeOf(typeof(Device)) };
                if(!EnumDisplayDevices(adapter,i,ref device,InterfaceName)) break;
                if((device.flags & Active)==0 || String.IsNullOrEmpty(device.path)) continue;
                var parts=device.path.Split('#');
                if(parts.Length!=4 || !String.Equals(parts[0],@"\\?\DISPLAY",StringComparison.OrdinalIgnoreCase)) continue;
                string key=@"HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Enum\DISPLAY\"+
                    parts[1]+@"\"+parts[2]+@"\Device Parameters";
                try {
                    double value=ParseDiagonal(Registry.GetValue(key,"EDID",null) as byte[]);
                    if(value==0) continue;
                    if(diagonal>0 && Math.Abs(value-diagonal)>1) return 0; // Ambiguous cloned displays.
                    diagonal=value;
                } catch(UnauthorizedAccessException) {
                } catch(System.Security.SecurityException) {
                } catch(System.IO.IOException) { } // A display can be unplugged mid-enumeration.
            }
            return diagonal;
        }

        internal static double ParseDiagonal(byte[] edid) {
            if(edid==null || edid.Length<128 || edid[0]!=0 || edid[7]!=0) return 0;
            for(int i=1;i<=6;i++) if(edid[i]!=255) return 0;
            int sum=0;
            for(int i=0;i<128;i++) sum+=edid[i];
            if((sum & 255)!=0) return 0;
            // Detailed timing descriptors carry the image size in mm. Use
            // only the diagonal, which is invariant under display rotation.
            for(int i=54;i<126;i+=18) {
                if(edid[i]==0 && edid[i+1]==0) continue;
                int w=edid[i+12]+((edid[i+14]>>4)<<8);
                int h=edid[i+13]+((edid[i+14]&15)<<8);
                if(w>=10 && h>=10 && w!=4095 && h!=4095) return Math.Sqrt(w*w+h*h);
            }
            // The base block is in centimetres. A zero dimension may mean
            // aspect ratio only, which cannot establish physical size.
            int x=edid[21], y=edid[22];
            return x>0 && y>0 ? 10*Math.Sqrt(x*x+y*y) : 0;
        }

        internal static double DpiScale(Rectangle bounds) {
            var point=new Point(bounds.Left+bounds.Width/2,bounds.Top+bounds.Height/2);
            var monitor=MonitorFromPoint(point,0);
            if(monitor==IntPtr.Zero) return 1;
            uint x,y;
            try {
                if(GetDpiForMonitor(monitor,0,out x,out y)==0 && x>0) return x/96.0;
            } catch(DllNotFoundException) {
            } catch(EntryPointNotFoundException) { }
            return 1;
        }
    }
}
