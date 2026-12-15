' SID Demo Composer launcher (no console window).
' Finds its own folder, so it keeps working if the project is moved.
Dim shell, fso, root
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
' ELECTRON_RUN_AS_NODE (set by some editors/tools) makes electron.exe run as plain Node and exit silently.
On Error Resume Next
shell.Environment("Process").Remove "ELECTRON_RUN_AS_NODE"
On Error GoTo 0
shell.CurrentDirectory = root
shell.Run Chr(34) & root & "\node_modules\electron\dist\electron.exe" & Chr(34) & " .", 0, False
Set shell = Nothing
