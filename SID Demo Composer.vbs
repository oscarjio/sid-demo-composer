' SID Demo Composer launcher ? no console window
Dim shell
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\OscarNiklasson\sidgen"
shell.Run Chr(34) & "C:\Users\OscarNiklasson\sidgen\node_modules\electron\dist\electron.exe" & Chr(34) & " .", 0, False
Set shell = Nothing
