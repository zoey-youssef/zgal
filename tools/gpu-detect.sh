#!/bin/bash
# Prints the name of the machine's GPU and exits 0: the first Vulkan device vulkaninfo lists that
# isn't a CPU (lavapipe, SwiftShader). Without one, prints why and exits 1. Any other status means
# the script couldn't run, which callers shouldn't take for a machine without a GPU.
#   tools/gpu-detect.sh
# For hooks that test only on a real GPU: the pre-push hook (tools/git-hooks/pre-push), and those
# of projects with this repository as a submodule.
set -u

if ! command -v vulkaninfo > /dev/null; then
    echo "vulkaninfo not found (is the Vulkan SDK on PATH?)"
    exit 1
fi
device=$(vulkaninfo --summary 2>/dev/null | awk '
    /deviceType *=/ { type = $NF }
    /deviceName *=/ && type != "" && type !~ /CPU/ { sub(/.*deviceName *= */, ""); print; exit }
')
if [ -z "$device" ]; then
    echo "no GPU Vulkan device found (vulkaninfo --summary)"
    exit 1
fi
echo "$device"
