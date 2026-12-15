' SID Demo Composer launcher (no console window).
' Finds its own folder, so it keeps working if the project is moved.
' Output from Electron goes to start-log.txt in the project folder.
Dim shell, fso, root, exe, logf
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
exe = root & "\node_modules\electron\dist\electron.exe"
logf = root & "\start-log.txt"
' ELECTRON_RUN_AS_NODE (set by some editors/tools) makes electron.exe run as plain Node and exit silently.
On Error Resume Next
shell.Environment("Process").Remove "ELECTRON_RUN_AS_NODE"
On Error GoTo 0
shell.CurrentDirectory = root
If Not fso.FileExists(exe) Then
  MsgBox "Electron saknas: " & exe & vbCrLf & "Kör npm install i " & root, vbExclamation, "SID Demo Composer"
  WScript.Quit 1
End If
shell.Run "cmd /c """"" & exe & """ . > """ & logf & """ 2>&1""", 0, False
Set shell = Nothing
