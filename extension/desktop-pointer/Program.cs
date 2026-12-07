using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text.Json;

internal static class Program
{
    private const int MaxMessageBytes = 4096;
    private const int HotkeyId = 1;
    private const uint HotkeyMessage = 0x0312;
    private const uint StopKey = 0x77; // F8
    private const uint StopModifiers = 0x4003; // MOD_NOREPEAT | MOD_CONTROL | MOD_ALT
    private const uint LeftDown = 0x0002, LeftUp = 0x0004;
    private const uint RightDown = 0x0008, RightUp = 0x0010;

    private static int Main(string[] args)
    {
        bool dryRun = args.Contains("--dry-run", StringComparer.Ordinal);
        using Stream input = Console.OpenStandardInput();
        using Stream output = Console.OpenStandardOutput();
        using Mutex? instance = dryRun ? null : new Mutex(false, @"Local\GlanceDesktopPointer");
        if (!dryRun)
        {
            // Chrome owns the allowed-origin check. The product-specific lock only permits one session.
            bool owns;
            try { owns = instance!.WaitOne(0); }
            catch (AbandonedMutexException) { owns = true; }
            if (!owns) return Failure(output, "Another Glance Windows pointer is already running.");
            SetProcessDpiAwarenessContext(new IntPtr(-4)); // Physical coordinates on mixed-DPI monitors
        }

        bool ready = false;
        double remainderX = 0, remainderY = 0;
        try
        {
            while (ReadMessage(input) is { } message)
            {
                using (message)
                {
                    JsonElement data = message.RootElement;
                    switch (data.GetProperty("type").GetString())
                    {
                        case "start" when !ready:
                            if (!dryRun && !RegisterStopHotkey())
                                return Failure(output, "Ctrl+Alt+F8 is unavailable. Close any app using it, then try again.");
                            ready = true;
                            Write(output, new { type = "ready" });
                            break;
                        case "move" when ready:
                            var dx = data.GetProperty("dx").GetDouble();
                            var dy = data.GetProperty("dy").GetDouble();
                            if (!ValidDelta(dx) || !ValidDelta(dy)) return Failure(output, "Invalid pointer movement.");
                            if (dryRun) Write(output, new { type = "move", dx, dy });
                            else if (!Move(dx, dy, ref remainderX, ref remainderY))
                                return Failure(output, "Windows rejected a pointer movement.");
                            break;
                        case "click" when ready:
                            string? button = data.GetProperty("button").GetString();
                            if (button is not ("left" or "right")) return Failure(output, "Invalid mouse button.");
                            if (dryRun) Write(output, new { type = "click", button });
                            else if (!Click(button == "left"))
                                return Failure(output, "Windows rejected a click. Check that the active application is running normally.");
                            break;
                        default:
                            return Failure(output, "Unexpected Windows pointer command.");
                    }
                }
            }
            return 0;
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or KeyNotFoundException or FormatException or EndOfStreamException)
        {
            return Failure(output, "Invalid message from Glance.");
        }
        catch (IOException) { return 0; } // Chrome closed the pipe.
    }

    private static bool ValidDelta(double value) => double.IsFinite(value) && Math.Abs(value) <= 0.08;

    private static bool RegisterStopHotkey()
    {
        var readiness = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            bool registered = RegisterHotKey(IntPtr.Zero, HotkeyId, StopModifiers, StopKey);
            readiness.SetResult(registered);
            if (!registered) return;
            try
            {
                while (GetMessage(out var message, IntPtr.Zero, 0, 0) > 0)
                {
                    if (message.Id == HotkeyMessage && message.WParam == HotkeyId) Environment.Exit(0);
                }
                Environment.Exit(1);
            }
            finally { UnregisterHotKey(IntPtr.Zero, HotkeyId); }
        }) { IsBackground = true };
        thread.Start();
        return readiness.Task.GetAwaiter().GetResult();
    }

    private static bool Move(double dx, double dy, ref double remainderX, ref double remainderY)
    {
        if (!GetCursorPos(out var point)) return false;
        // Use primary-screen dimensions as the speed scale. Relative motion can cross monitors.
        remainderX += dx * GetSystemMetrics(0);
        remainderY += dy * GetSystemMetrics(1);
        var x = (int)remainderX;
        var y = (int)remainderY;
        remainderX -= x;
        remainderY -= y;
        return (x == 0 && y == 0) || SetCursorPos(point.X + x, point.Y + y);
    }

    private static bool Click(bool left)
    {
        Input down = new() { Mouse = new MouseInput { Flags = left ? LeftDown : RightDown } };
        Input up = new() { Mouse = new MouseInput { Flags = left ? LeftUp : RightUp } };
        int size = Marshal.SizeOf<Input>();
        var sent = SendInput(2, [down, up], size);
        if (sent == 1) SendInput(1, [up], size);
        return sent == 2;
    }

    private static JsonDocument? ReadMessage(Stream input)
    {
        Span<byte> header = stackalloc byte[4];
        int first = input.ReadByte();
        if (first < 0) return null;
        header[0] = (byte)first;
        input.ReadExactly(header[1..]);
        int length = BinaryPrimitives.ReadInt32LittleEndian(header);
        if (length <= 0 || length > MaxMessageBytes) throw new JsonException("Invalid length.");
        var payload = new byte[length];
        input.ReadExactly(payload);
        return JsonDocument.Parse(payload);
    }

    private static void Write(Stream output, object data)
    {
        byte[] payload = JsonSerializer.SerializeToUtf8Bytes(data);
        Span<byte> header = stackalloc byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(header, payload.Length);
        output.Write(header);
        output.Write(payload);
        output.Flush();
    }

    private static int Failure(Stream output, string message)
    {
        Write(output, new { type = "error", message });
        return 1;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Message
    {
        public IntPtr Window;
        public uint Id;
        public nuint WParam;
        public IntPtr LParam;
        public uint Time;
        public Point Position;
        public uint Private;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput
    {
        public int X, Y;
        public uint Data, Flags, Time;
        public nuint Extra;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input { public uint Type; public MouseInput Mouse; }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] private static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll", EntryPoint = "GetMessageW")] private static extern int GetMessage(out Message message, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int metric);
    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, [In] Input[] inputs, int size);
}
