$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
try {
 $root=[IO.Path]::GetFullPath($env:WB_GUI_PRIVATE_ROOT)
 if($root -notmatch '^[A-Za-z]:\\' -or $env:WB_GUI_PRIVATE_CREATE -notin @('0','1')){throw 'unsafe'}
 $create=$env:WB_GUI_PRIVATE_CREATE -eq '1'
 $files=@();if($env:WB_GUI_PRIVATE_FILES){$files=$env:WB_GUI_PRIVATE_FILES -split '\|'}
 $user=[Security.Principal.WindowsIdentity]::GetCurrent().User
 # These are Windows' privileged authorities, not machine/user-specific SIDs.
 $trusted=@($user.Value,'S-1-5-18','S-1-5-32-544')
 $ancestorOwners=@($trusted)
 try{$ancestorOwners+=([Security.Principal.NTAccount]::new('NT SERVICE','TrustedInstaller')).Translate([Security.Principal.SecurityIdentifier]).Value}catch{}
 $inheritedOnly=[Security.AccessControl.PropagationFlags]::InheritOnly
 # Add-subdirectory alone on a volume root does not permit replacing an
 # existing owned entry. Delete/change-permissions/write-object rights do.
 $mutableAncestorRights=2 -bor 16 -bor 64 -bor 256 -bor 65536 -bor 262144 -bor 524288 -bor 268435456 -bor 1073741824
 function AssertDirectoryChain([string]$path) {
  for($cursor=$path;$cursor;$cursor=[IO.Path]::GetDirectoryName($cursor.TrimEnd('\'))){
   if(-not [IO.Directory]::Exists($cursor)){if([IO.File]::Exists($cursor)){throw 'unsafe'};continue}
   $attributes=[IO.File]::GetAttributes($cursor)
   if(-not ($attributes -band [IO.FileAttributes]::Directory) -or ($attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'unsafe'}
   $acl=[IO.Directory]::GetAccessControl($cursor)
   if($ancestorOwners -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value){throw 'unsafe'}
   foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
    if($rule.AccessControlType -eq 'Allow' -and -not ($rule.PropagationFlags -band $inheritedOnly) -and $trusted -notcontains $rule.IdentityReference.Value -and ([int64]$rule.FileSystemRights -band $mutableAncestorRights)){throw 'unsafe'}
   }
   if([IO.Path]::GetPathRoot($cursor) -eq $cursor){break}
  }
 }
 function AssertPrivate([string]$path,[bool]$directory) {
  $attributes=[IO.File]::GetAttributes($path)
  if([bool]($attributes -band [IO.FileAttributes]::Directory) -ne $directory -or ($attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'unsafe'}
  if($directory){$acl=[IO.Directory]::GetAccessControl($path)}else{$acl=[IO.File]::GetAccessControl($path)}
  if($trusted -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value){throw 'unsafe'}
  $allowCount=0
  foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($rule.AccessControlType -eq 'Allow'){$allowCount++;if($trusted -notcontains $rule.IdentityReference.Value -and [int64]$rule.FileSystemRights -ne 0){throw 'unsafe'}}}
  if($allowCount -eq 0){throw 'unsafe'}
 }
 AssertDirectoryChain $root
 if(-not [IO.Directory]::Exists($root)){
  if(-not $create){throw 'unsafe'}
  $security=[Security.AccessControl.DirectorySecurity]::new()
  $security.SetOwner($user)
  $security.SetAccessRuleProtection($true,$false)
  foreach($sid in $trusted){
   $rule=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),[Security.AccessControl.FileSystemRights]::FullControl,([Security.AccessControl.InheritanceFlags]::ObjectInherit -bor [Security.AccessControl.InheritanceFlags]::ContainerInherit),[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow)
   [void]$security.AddAccessRule($rule)
  }
  [void][IO.Directory]::CreateDirectory($root,$security)
 }
 AssertDirectoryChain $root
 AssertPrivate $root $true
 foreach($name in $files){
  if($name -isnot [string] -or $name -notmatch '^[-A-Za-z0-9_.]{1,255}$' -or $name -eq '.' -or $name -eq '..'){throw 'unsafe'}
  $file=[IO.Path]::Combine($root,$name)
  if([IO.File]::Exists($file) -or [IO.Directory]::Exists($file)){AssertPrivate $file $false}
 }
 [Console]::Out.WriteLine('{"ok":true}')
} catch {
 [Console]::Out.WriteLine('{"ok":false,"reason":"UNSAFE_PRIVATE_STATE"}')
 exit 1
}
