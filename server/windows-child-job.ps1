# Fixed containment for metadata-only storage children. No command text is
# evaluated: argument values go through Windows argv quoting to Process.Start.
$ErrorActionPreference='Stop'
$job=[IntPtr]::Zero;$limits=[IntPtr]::Zero;$accounting=[IntPtr]::Zero
$exitCode=1
try {
 # Define the few kernel imports directly; no Add-Type/compiler/module load.
 $assembly=[AppDomain]::CurrentDomain.DefineDynamicAssembly([Reflection.AssemblyName]::new('WorkBundleStorageJob'),[Reflection.Emit.AssemblyBuilderAccess]::Run)
 $module=$assembly.DefineDynamicModule('Native')
 $builder=$module.DefineType('StorageJob',[Reflection.TypeAttributes]'Public,Abstract,Sealed')
 function ImportNative([string]$name,[Type]$result,[Type[]]$parameters){
  $method=$builder.DefinePInvokeMethod($name,'kernel32.dll',[Reflection.MethodAttributes]'Public,Static,PinvokeImpl',[Reflection.CallingConventions]::Standard,$result,$parameters,[Runtime.InteropServices.CallingConvention]::Winapi,[Runtime.InteropServices.CharSet]::Unicode)
  $method.SetImplementationFlags([Reflection.MethodImplAttributes]::PreserveSig)
 }
 ImportNative 'CreateJobObjectW' ([IntPtr]) @([IntPtr],[string])
 ImportNative 'SetInformationJobObject' ([bool]) @([IntPtr],[int],[IntPtr],[uint32])
 ImportNative 'AssignProcessToJobObject' ([bool]) @([IntPtr],[IntPtr])
 ImportNative 'QueryInformationJobObject' ([bool]) @([IntPtr],[int],[IntPtr],[uint32],[IntPtr])
 ImportNative 'CloseHandle' ([bool]) @([IntPtr])
 $native=$builder.CreateType()
 $job=$native::CreateJobObjectW([IntPtr]::Zero,$null)
 if($job -eq [IntPtr]::Zero){throw 'unavailable'}
 $size=if([IntPtr]::Size -eq 8){144}else{112}
 $limits=[Runtime.InteropServices.Marshal]::AllocHGlobal($size)
 [Runtime.InteropServices.Marshal]::Copy([byte[]]::new($size),0,$limits,$size)
 # JOBOBJECT_EXTENDED_LIMIT_INFORMATION.BasicLimitInformation.LimitFlags
 [Runtime.InteropServices.Marshal]::WriteInt32($limits,16,0x2000) # KILL_ON_JOB_CLOSE; no breakaway
 if(-not $native::SetInformationJobObject($job,9,$limits,$size)){throw 'unavailable'}
 $self=[Diagnostics.Process]::GetCurrentProcess()
 try{if(-not $native::AssignProcessToJobObject($job,$self.Handle)){throw 'unavailable'}}finally{$self.Dispose()}
 # Assignment precedes Process.Start: even abrupt wrapper death kills every
 # descendant. The unnamed noninheritable job handle stays in this wrapper.
 $count=[int]$env:WB_GUI_JOB_ARG_COUNT
 if($count -lt 0 -or $count -gt 128 -or -not $env:WB_GUI_JOB_PROGRAM){throw 'unavailable'}
 $arguments=[Collections.Generic.List[string]]::new()
 for($index=0;$index -lt $count;$index++){
  $value=[Environment]::GetEnvironmentVariable('WB_GUI_JOB_ARG_'+$index)
  if($null -eq $value){throw 'unavailable'}
  $value=[regex]::Replace($value,'(\\*)"','$1$1\"')
  $value=[regex]::Replace($value,'(\\+)$','$1$1')
  $arguments.Add('"'+$value+'"')
 }
 $start=[Diagnostics.ProcessStartInfo]::new()
 $start.FileName=$env:WB_GUI_JOB_PROGRAM;$start.Arguments=[string]::Join(' ',$arguments)
 $start.WorkingDirectory=[Environment]::CurrentDirectory
 $start.UseShellExecute=$false;$start.CreateNoWindow=$true
 $start.RedirectStandardInput=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
 # Internal launcher metadata is not forwarded to the measured child.
 [void]$start.EnvironmentVariables.Remove('WB_GUI_JOB_PROGRAM');[void]$start.EnvironmentVariables.Remove('WB_GUI_JOB_ARG_COUNT')
 for($index=0;$index -lt $count;$index++){[void]$start.EnvironmentVariables.Remove('WB_GUI_JOB_ARG_'+$index)}
 $child=[Diagnostics.Process]::new();$child.StartInfo=$start
 try{
  if(-not $child.Start()){throw 'unavailable'}
  $child.StandardInput.Close()
  $stdout=$child.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
  $stderr=$child.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
  $child.WaitForExit();$stdout.GetAwaiter().GetResult();$stderr.GetAwaiter().GetResult();$exitCode=$child.ExitCode
 }finally{$child.Dispose()}
 $accounting=[Runtime.InteropServices.Marshal]::AllocHGlobal(48)
 if(-not $native::QueryInformationJobObject($job,1,$accounting,48,[IntPtr]::Zero) -or [Runtime.InteropServices.Marshal]::ReadInt32($accounting,40) -ne 1){throw 'unavailable'}
 # Only the wrapper is left. Disable kill-on-close so normal close can report
 # the measured child's status. Orphans/errors keep kill-on-close enabled.
 [Runtime.InteropServices.Marshal]::WriteInt32($limits,16,0)
 if(-not $native::SetInformationJobObject($job,9,$limits,$size)){throw 'unavailable'}
} catch {$exitCode=1}
finally {
 if($limits -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::FreeHGlobal($limits)}
 if($accounting -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::FreeHGlobal($accounting)}
 if($job -ne [IntPtr]::Zero){[void]$native::CloseHandle($job)}
}
exit $exitCode
