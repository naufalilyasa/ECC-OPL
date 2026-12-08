-- installer/test/matrix/vm-create-ubuntu.applescript
--
-- Create the ECC-OPL Linux test VM in UTM from the verified Ubuntu arm64 cloud
-- image (main disk) + the NoCloud seed ISO (removable CD).
--
-- Traps encoded (documented from the plan):
--   * POSIX file coercion is computed OUTSIDE the tell block (else -1728).
--   * serial ports is a plural property that compiles to a singular one; use the
--     raw «class SrPt» (else -1700).
--
-- Usage: osascript installer/test/matrix/vm-create-ubuntu.applescript <cloudimg.qcow2> <seed.iso>

on run argv
	if (count of argv) is less than 2 then
		error "usage: vm-create-ubuntu.applescript <cloudimg> <seed.iso>"
	end if
	set cloudSrc to POSIX file (item 1 of argv)
	set seedSrc to POSIX file (item 2 of argv)
	-- guest size is in MiB (per UTM sdef): 20480 MiB = 20 GiB virtual root disk.
	set rootDiskMiB to 20480

	tell application "UTM"
		set newVM to make new virtual machine with properties {backend:qemu, configuration:{name:"ecc-linux-arm64", architecture:"aarch64", memory:4096, cpu cores:4, hypervisor:true, uefi:true, drives:{{guest size:rootDiskMiB, source:cloudSrc}, {removable:true, source:seedSrc}}, network interfaces:{{mode:shared}}}}
	end tell
	return "created"
end run
