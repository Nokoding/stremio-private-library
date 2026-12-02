' Starts the add-on with no visible window. Task Scheduler runs this with wscript.exe.
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\stremio-addon"
sh.Run "cmd /c node server.mjs >> logs\server.log 2>&1", 0, True
