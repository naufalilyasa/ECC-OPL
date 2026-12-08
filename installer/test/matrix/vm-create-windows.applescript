-- installer/test/matrix/vm-create-windows.applescript
--
-- Create the ECC-OPL Windows 11 ARM64 test VM in UTM.
--   * TPM 2.0 + UEFI  (Windows 11 requirements; UTM loads Secure Boot keys)
--   * rtc local time   (required for Windows)
--   * 64 GiB sparse NVMe main disk  -> Windows Setup target, Disk 0
--     (NVMe because Windows has the driver built in; VirtIO would be invisible)
--   * Windows ISO as a FIXED USB disk, not a CD. Windows bootmgr only shows the
--     interactive "Press any key to boot from CD..." prompt for CD media; as a
--     hard disk it boots straight into Setup with no keyboard input needed.
--   * payload FAT image as a second FIXED USB disk: read-write inside the guest,
--     so firstlogon.ps1 can write result/ back to it. The host reads the results
--     from the VM's copied qcow2 after shutdown (see collect-windows-result.sh).
--
-- Usage: osascript vm-create-windows.applescript <windows.iso> <payload.img>

on run argv
	if (count of argv) is less than 2 then
		error "usage: vm-create-windows.applescript <windows.iso> <payload.img>"
	end if
	set isoSrc to POSIX file (item 1 of argv)
	set payloadSrc to POSIX file (item 2 of argv)

	tell application "UTM"
		set newVM to make new virtual machine with properties {backend:qemu, configuration:{name:"ecc-windows-arm64", architecture:"aarch64", memory:4096, cpu cores:4, hypervisor:true, uefi:true, tpm:true, rtc local time:true, drives:{{guest size:65536, interface:NVMe}, {removable:true, interface:USB, source:isoSrc}, {interface:USB, source:payloadSrc}}, network interfaces:{{mode:shared}}, displays:{{hardware:"virtio-ramfb"}}, qemu additional arguments:{{argument string:"-monitor tcp:127.0.0.1:5599,server,nowait"}}}}
	end tell
	return "created"
end run
