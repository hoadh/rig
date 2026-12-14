#!/bin/bash
# Skills Installation Script for Linux/macOS
# Installs all dependencies for Claude Code skills
#
# Plugin install (../.claude-plugin/plugin.json exists): installs system packages and global npm tools only.
# Skill npm deps and the Python venv are handled by `rig-init --deps` (~/.claude/rig/deps, ~/.claude/rig/venv).
# Other roots (Antigravity copy): also installs skill npm deps in place and builds skills/.venv.
# sudo is used only with --with-sudo (or when already root).
#
# Exit codes:
#   0 = Success (warnings such as "not on PATH" may still be printed)
#   1 = Fatal error (a critical dependency is missing: Node.js, Python or its venv on non-plugin roots)
#   2 = Partial success (some optional deps failed)

# set -e removed - we handle errors per-phase

# Parse command line arguments
SKIP_CONFIRM=false
WITH_SUDO=false
RESUME_MODE=false
RETRY_FAILED=false
while [[ "$#" -gt 0 ]]; do
    case $1 in
        -y|--yes) SKIP_CONFIRM=true ;;
        --with-sudo) WITH_SUDO=true ;;
        --resume) RESUME_MODE=true ;;
        --retry-failed) RETRY_FAILED=true ;;
        *) echo "Unknown parameter: $1"; exit 1 ;;
    esac
    shift
done

# Check for NON_INTERACTIVE environment variable
if [[ -n "${NON_INTERACTIVE}" ]]; then
    SKIP_CONFIRM=true
fi

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$SCRIPT_DIR/.venv"
# Plugin root: the plugin dir is a replaceable cache, so state and the error summary live in ~/.claude/rig/install.
IS_PLUGIN_ROOT=false
if [[ -f "$SCRIPT_DIR/../.claude-plugin/plugin.json" ]]; then
    IS_PLUGIN_ROOT=true
    STATE_DIR="$HOME/.claude/rig/install"
    mkdir -p "$STATE_DIR"
else
    STATE_DIR="$SCRIPT_DIR"
fi
STATE_FILE="$STATE_DIR/.install-state.json"
LOG_DIR="$VENV_DIR/logs"

# Installation tracking arrays (Bash 3.2+ compatible - indexed arrays only)
declare -a INSTALLED_CRITICAL=()
declare -a INSTALLED_OPTIONAL=()
declare -a FAILED_OPTIONAL=()
declare -a FAILED_CRITICAL=()
declare -a FAILED_PIP=()
declare -a WARNINGS=()
declare -a SKIPPED_SUDO=()
FINAL_EXIT_CODE=0

# Detect OS (including WSL and Windows shells)
detect_os() {
    if [[ "$OSTYPE" == "darwin"* ]]; then
        echo "macos"
    elif [[ "$OSTYPE" == "linux-gnu"* ]] || [[ "$OSTYPE" == "linux"* ]]; then
        # Check for WSL
        if [[ -f /proc/version ]] && grep -qi microsoft /proc/version 2>/dev/null; then
            echo "wsl"
        else
            echo "linux"
        fi
    elif [[ "$OSTYPE" == "msys" ]] || [[ "$OSTYPE" == "mingw"* ]]; then
        echo "msys"  # Git Bash / MSYS2
    elif [[ "$OSTYPE" == "cygwin" ]]; then
        echo "cygwin"
    else
        echo "unknown"
    fi
}

# Detect Linux distribution (for package manager selection)
detect_distro() {
    # WSL uses the underlying Linux distro
    if [[ "$OS" != "linux" ]] && [[ "$OS" != "wsl" ]]; then
        echo "none"
        return
    fi

    # Alpine detection (check first - most specific)
    if [[ -f /etc/alpine-release ]]; then
        echo "alpine"
    # Arch Linux detection
    elif [[ -f /etc/arch-release ]] || command_exists pacman; then
        echo "arch"
    # Debian/Ubuntu detection
    elif command_exists apt-get; then
        echo "debian"
    # RHEL/CentOS/Fedora detection
    elif command_exists dnf; then
        echo "redhat"
    elif command_exists yum; then
        echo "redhat"
    else
        echo "unknown"
    fi
}

# Package manager abstraction - update package lists
pkg_update() {
    case "$DISTRO" in
        alpine)
            apk update
            ;;
        arch)
            pacman -Sy
            ;;
        debian)
            apt-get update -qq
            ;;
        redhat)
            dnf check-update || true
            ;;
        *)
            print_warning "Unknown distro, skipping package update"
            ;;
    esac
}

# Package manager abstraction - install package
# Usage: pkg_install <package_name>
pkg_install() {
    local package_name="$1"

    case "$DISTRO" in
        alpine)
            apk add --no-cache "$package_name"
            ;;
        arch)
            pacman -S --noconfirm "$package_name"
            ;;
        debian)
            apt-get install -y "$package_name"
            ;;
        redhat)
            dnf install -y "$package_name"
            ;;
        *)
            print_warning "Unknown distro, cannot install $package_name"
            return 1
            ;;
    esac
}

# Print functions (must be defined before check_bash_version)
print_header() {
    echo -e "\n${BLUE}===================================================${NC}"
    echo -e "${BLUE}$1${NC}"
    echo -e "${BLUE}===================================================${NC}\n"
}

print_success() {
    echo -e "${GREEN}✓${NC} $1"
}

print_warning() {
    echo -e "${YELLOW}⚠${NC} $1"
}

print_error() {
    echo -e "${RED}✗${NC} $1"
}

print_info() {
    echo -e "${BLUE}ℹ${NC} $1"
}

# Check Bash version (3.2+ required for compatibility)
check_bash_version() {
    # Get major version number
    bash_major="${BASH_VERSINFO[0]}"

    if [ "$bash_major" -lt 3 ]; then
        print_error "Bash 3.0+ required (found Bash $BASH_VERSION)"
        print_info "Please upgrade Bash and re-run this script"
        exit 1
    fi

    if [ "$bash_major" -lt 4 ]; then
        print_warning "Bash 3.x detected (Bash 4+ recommended)"

        if [[ "$OSTYPE" == "darwin"* ]]; then
            print_info "macOS ships with Bash 3.2 by default"
            print_info "For better compatibility: brew install bash"
            print_info "Then use: /usr/local/bin/bash install.sh"
        fi

        print_info "Continuing with compatibility mode..."
    fi
}

OS=$(detect_os)

# Windows shells (Git Bash/MSYS/Cygwin): this script targets Linux/macOS/WSL.
# Redirect to install.ps1 before touching Python (python3 is a Store stub there).
if [[ "$OS" == "msys" ]] || [[ "$OS" == "cygwin" ]]; then
    echo "Windows detected. Run: powershell -ExecutionPolicy Bypass -File $SCRIPT_DIR\\install.ps1" >&2
    exit 1
fi

check_bash_version

# Check if command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Initialize distro detection (after command_exists is defined)
DISTRO=$(detect_distro)

# ============================================================================
# Installation Tracking Functions
# ============================================================================

track_success() {
    local category="$1" name="$2"
    if [[ "$category" == "critical" ]]; then
        INSTALLED_CRITICAL+=("$name")
    else
        INSTALLED_OPTIONAL+=("$name")
    fi
}

track_failure() {
    local category="$1" name="$2" reason="$3"
    if [[ "$category" == "critical" ]]; then
        FAILED_CRITICAL+=("$name: $reason")
        FINAL_EXIT_CODE=1
    else
        FAILED_OPTIONAL+=("$name: $reason")
        [[ "$FINAL_EXIT_CODE" == "0" ]] && FINAL_EXIT_CODE=2
    fi
}

track_skipped() {
    local name="$1" reason="$2"
    SKIPPED_SUDO+=("$name: $reason")
}

track_warning() {
    WARNINGS+=("$1")
}

# ============================================================================
# State Persistence Functions
# ============================================================================

# Initialize or load state
init_state() {
    if [[ "$RESUME_MODE" == "true" ]] && [[ -f "$STATE_FILE" ]]; then
        print_info "Resuming from previous installation..."
        return 0
    fi

    # Create fresh state
    cat > "$STATE_FILE" << EOF
{
  "version": 1,
  "started_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "last_updated": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "phases": {
    "system_deps": "pending",
    "node_deps": "pending",
    "python_env": "pending",
    "verify": "pending"
  },
  "packages": {
    "installed": [],
    "failed": [],
    "skipped": []
  }
}
EOF
}

# Update phase status
update_phase() {
    local phase="$1" status="$2"
    if [[ ! -f "$STATE_FILE" ]]; then
        return 0
    fi
    local temp_file="$STATE_FILE.tmp"

    # Simple sed replacement (jq not required)
    sed "s/\"$phase\": \"[^\"]*\"/\"$phase\": \"$status\"/" "$STATE_FILE" > "$temp_file"
    mv "$temp_file" "$STATE_FILE"

    # Update timestamp
    sed "s/\"last_updated\": \"[^\"]*\"/\"last_updated\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"/" "$STATE_FILE" > "$temp_file"
    mv "$temp_file" "$STATE_FILE"
}

# Check if phase is already done (for resume)
phase_done() {
    local phase="$1"
    grep -q "\"$phase\": \"done\"" "$STATE_FILE" 2>/dev/null
}

# Clean state file (on complete success)
clean_state() {
    if [[ -f "$STATE_FILE" ]]; then
        rm -f "$STATE_FILE"
        print_info "Installation state cleaned (success)"
    fi
}

# ============================================================================
# Build Tools Detection
# ============================================================================

# Check if system has C build tools for compiling Python packages
has_build_tools() {
    if command_exists gcc || command_exists clang; then
        if [[ "$OS" == "linux" ]]; then
            # Check for Python dev headers
            if [[ -f /usr/include/python3*/Python.h ]] || \
               python3-config --includes &>/dev/null; then
                return 0
            fi
        elif [[ "$OS" == "macos" ]]; then
            # macOS: Xcode command line tools include headers
            if xcode-select -p &>/dev/null; then
                return 0
            fi
        fi
    fi
    return 1
}

# Try pip install with wheel-first fallback
# Returns: 0=success, 1=failed
try_pip_install() {
    local package_spec="$1"
    local log_file="$2"
    local package_name="${package_spec%%[=<>]*}"  # Strip version specifier

    # Phase 1: Try with prefer-binary (wheels first)
    if pip install "$package_spec" --prefer-binary 2>&1 | tee -a "$log_file"; then
        return 0
    fi

    # Phase 2: Check if we can build from source
    if ! has_build_tools; then
        print_warning "$package_name: No wheel available, no build tools"
        if [[ "$OS" == "linux" ]] || [[ "$OS" == "wsl" ]]; then
            case "$DISTRO" in
                alpine)
                    print_info "Install build tools: apk add build-base python3-dev"
                    ;;
                arch)
                    print_info "Install build tools: sudo pacman -S base-devel python"
                    ;;
                debian)
                    print_info "Install build tools: sudo apt-get install gcc python3-dev"
                    ;;
                redhat)
                    print_info "Install build tools: sudo dnf install gcc python3-devel"
                    ;;
                *)
                    print_info "Install build tools: gcc and python3-dev equivalent"
                    ;;
            esac
        elif [[ "$OS" == "macos" ]]; then
            print_info "Install build tools: xcode-select --install"
        fi
        return 1
    fi

    # Phase 3: Try source build
    print_info "Trying source build for $package_name..."
    if pip install "$package_spec" --no-binary "$package_name" 2>&1 | tee -a "$log_file"; then
        print_success "$package_name installed (source build)"
        return 0
    fi

    print_error "$package_name: Both wheel and source build failed"
    return 1
}

# Install system package - no prompts, just install or skip
# CLI controls sudo via --with-sudo flag
install_system_package() {
    local package_name="$1"
    local display_name="$2"
    local check_commands="$3"  # Comma-separated commands to check

    # Check if already installed (check multiple commands)
    IFS=',' read -ra cmds <<< "$check_commands"
    for cmd in "${cmds[@]}"; do
        if command_exists "$cmd"; then
            print_success "$display_name already installed"
            track_success "optional" "$display_name"
            return 0
        fi
    done

    # macOS: brew doesn't need sudo
    if [[ "$OS" == "macos" ]]; then
        print_info "Installing $display_name..."
        if brew install "$package_name" 2>/dev/null; then
            print_success "$display_name installed"
            track_success "optional" "$display_name"
            return 0
        else
            print_warning "$display_name: brew install failed"
            track_failure "optional" "$display_name" "brew install failed"
            return 1
        fi
    fi

    # Linux: only install if --with-sudo was passed (except Alpine which often runs as root)
    if [[ "$WITH_SUDO" == "true" ]] || [[ "$DISTRO" == "alpine" && "$(id -u)" == "0" ]]; then
        print_info "Installing $display_name..."
        if [[ "$WITH_SUDO" == "true" ]]; then
            # Call package manager directly with sudo (functions don't work with sudo)
            local install_result=0
            case "$DISTRO" in
                alpine) sudo apk add --no-cache "$package_name" || install_result=1 ;;
                arch) sudo pacman -S --noconfirm "$package_name" || install_result=1 ;;
                debian) sudo apt-get install -y "$package_name" || install_result=1 ;;
                redhat) sudo dnf install -y "$package_name" || install_result=1 ;;
                *) install_result=1 ;;
            esac
            if [[ "$install_result" -eq 0 ]]; then
                print_success "$display_name installed"
                track_success "optional" "$display_name"
                return 0
            else
                print_warning "$display_name: package install failed"
                track_failure "optional" "$display_name" "package install failed"
                return 1
            fi
        else
            # Alpine as root (no sudo needed)
            if pkg_install "$package_name"; then
                print_success "$display_name installed"
                track_success "optional" "$display_name"
                return 0
            else
                print_warning "$display_name: package install failed"
                track_failure "optional" "$display_name" "package install failed"
                return 1
            fi
        fi
    else
        # No sudo permission - track as skipped
        print_info "$display_name: skipped (no --with-sudo)"
        track_skipped "$display_name" "requires sudo"
        return 0  # Don't fail, just skip
    fi
}

# Check and install system package manager
check_package_manager() {
    if [[ "$OS" == "macos" ]]; then
        if ! command_exists brew; then
            print_warning "Homebrew not found. Installing Homebrew..."
            /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
            print_success "Homebrew installed"
        else
            print_success "Homebrew found"
        fi
    elif [[ "$OS" == "linux" ]] || [[ "$OS" == "wsl" ]]; then
        case "$DISTRO" in
            alpine)
                print_success "apk found (Alpine Linux)"
                ;;
            arch)
                print_success "pacman found (Arch Linux)"
                ;;
            debian)
                print_success "apt-get found (Debian/Ubuntu)"
                ;;
            redhat)
                if command_exists dnf; then
                    print_success "dnf found (RHEL/Fedora)"
                else
                    print_success "yum found (RHEL/CentOS)"
                fi
                ;;
            *)
                print_warning "No supported package manager found (apk, pacman, apt-get, dnf, or yum)"
                print_info "System packages will be skipped"
                ;;
        esac
    elif [[ "$OS" == "msys" ]] || [[ "$OS" == "cygwin" ]]; then
        print_warning "Windows shell detected ($OS)"
        print_info "System package installation not supported"
        print_info "Please install dependencies manually or use WSL"
    fi
}

# Install system dependencies
install_system_deps() {
    print_header "Installing System Dependencies"

    # Update package cache if we have permission (Linux only)
    if [[ "$OS" == "linux" ]]; then
        if [[ "$WITH_SUDO" == "true" ]]; then
            print_info "Updating package lists..."
            # Call package manager directly with sudo (functions don't work with sudo)
            case "$DISTRO" in
                alpine) sudo apk update ;;
                arch) sudo pacman -Sy ;;
                debian) sudo apt-get update -qq ;;
                redhat) sudo dnf check-update || true ;;
            esac
        elif [[ "$DISTRO" == "alpine" && "$(id -u)" == "0" ]]; then
            # Alpine as root (no sudo needed)
            print_info "Updating package lists..."
            pkg_update
        fi
    fi

    # FFmpeg (used by media for media processing)
    install_system_package "ffmpeg" "FFmpeg" "ffmpeg"

    # ImageMagick (image editing for media and ui-ux-designer)
    install_system_package "imagemagick" "ImageMagick" "magick,convert"

    # PostgreSQL client (optional - just check)
    if command_exists psql; then
        print_success "PostgreSQL client already installed"
    fi

    # New binaries may land in PATH dirs the shell has cached lookups for.
    hash -r 2>/dev/null || true
}

# Install Node.js and npm packages
install_node_deps() {
    print_header "Installing Node.js Dependencies"

    # Check Node.js
    if command_exists node; then
        NODE_VERSION=$(node --version)
        print_success "Node.js already installed ($NODE_VERSION)"
    else
        print_info "Installing Node.js..."
        if [[ "$OS" == "macos" ]]; then
            brew install node
        elif [[ "$OS" == "linux" ]] || [[ "$OS" == "wsl" ]]; then
            case "$DISTRO" in
                alpine)
                    # Alpine: install via apk
                    if [[ "$(id -u)" == "0" ]]; then
                        apk add --no-cache nodejs npm
                    elif [[ "$WITH_SUDO" == "true" ]]; then
                        sudo apk add --no-cache nodejs npm
                    else
                        print_warning "Node.js installation requires root or --with-sudo"
                        print_info "Run: apk add nodejs npm"
                        return 1
                    fi
                    ;;
                arch)
                    # Arch: install via pacman
                    if [[ "$(id -u)" == "0" ]]; then
                        pacman -S --noconfirm nodejs npm
                    elif [[ "$WITH_SUDO" == "true" ]]; then
                        sudo pacman -S --noconfirm nodejs npm
                    else
                        print_warning "Node.js installation requires root or --with-sudo"
                        print_info "Run: sudo pacman -S nodejs npm"
                        return 1
                    fi
                    ;;
                debian)
                    # Debian/Ubuntu: use nodesource (needs sudo)
                    if [[ "$WITH_SUDO" != "true" ]]; then
                        print_warning "Node.js installation requires --with-sudo"
                        print_info "Install Node.js 20+ from https://nodejs.org or rerun with --with-sudo"
                        track_failure "critical" "Node.js" "requires --with-sudo"
                        return 1
                    fi
                    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
                    sudo apt-get install -y nodejs
                    ;;
                redhat)
                    # RHEL/CentOS/Fedora: use nodesource (needs sudo)
                    if [[ "$WITH_SUDO" != "true" ]]; then
                        print_warning "Node.js installation requires --with-sudo"
                        print_info "Install Node.js 20+ from https://nodejs.org or rerun with --with-sudo"
                        track_failure "critical" "Node.js" "requires --with-sudo"
                        return 1
                    fi
                    curl -fsSL https://rpm.nodesource.com/setup_20.x | sudo bash -
                    if command_exists dnf; then
                        sudo dnf install -y nodejs
                    else
                        sudo yum install -y nodejs
                    fi
                    ;;
                *)
                    print_warning "Unknown distro, cannot install Node.js automatically"
                    print_info "Please install Node.js manually"
                    return 1
                    ;;
            esac
        elif [[ "$OS" == "msys" ]] || [[ "$OS" == "cygwin" ]]; then
            print_warning "Cannot install Node.js in $OS environment"
            print_info "Please install Node.js from https://nodejs.org"
            print_info "Or use WSL for better compatibility"
            return 1
        fi
        print_success "Node.js installed"
    fi

    # Install global npm packages
    print_info "Installing global npm packages..."

    # Package name to CLI command mapping (some packages have different CLI names)
    # Using indexed array with colon-separated pairs for Bash 3.2+ compatibility
    npm_packages=(
        "pnpm:pnpm"
        "repomix:repomix"
    )

    # npm 11+ asks for an explicit approval of install scripts (pnpm has one).
    local npm_major
    npm_major=$(npm --version 2>/dev/null | cut -d. -f1)
    [[ "$npm_major" =~ ^[0-9]+$ ]] || npm_major=0

    for package_pair in "${npm_packages[@]}"; do
        # Split "package:command" on colon
        IFS=':' read -r package cmd <<< "$package_pair"

        if command_exists "$cmd" || npm list -g "$package" >/dev/null 2>&1; then
            print_success "$package already installed"
        else
            print_info "Installing $package..."
            local npm_args=(install -g --no-audit --no-fund)
            if [[ "$npm_major" -ge 11 && "$package" == "pnpm" ]]; then
                npm_args+=(--allow-scripts=pnpm)
            fi
            if ! npm "${npm_args[@]}" "$package"; then
                if [[ "$WITH_SUDO" == "true" ]]; then
                    print_warning "Failed to install $package globally. Retrying with sudo (--with-sudo)..."
                    sudo npm "${npm_args[@]}" "$package" || {
                        track_failure "optional" "$package" "npm install -g failed"
                        continue
                    }
                else
                    print_warning "Failed to install $package globally (no write access to the npm prefix?)"
                    print_info "Fix: npm config set prefix ~/.npm-global, add ~/.npm-global/bin to PATH, rerun; or rerun with --with-sudo"
                    track_failure "optional" "$package" "npm install -g failed"
                    continue
                fi
            fi
        fi
        hash -r 2>/dev/null || true
        if command_exists "$cmd"; then
            print_success "$package is available"
            track_success "optional" "$package"
        else
            local npm_bin
            npm_bin="$(npm config get prefix 2>/dev/null)/bin"
            print_warning "$package is installed in $npm_bin, which is not on PATH"
            track_success "optional" "$package"
            track_warning "$package is installed but $npm_bin is not on PATH. Add to your shell profile: export PATH=\"\$PATH:$npm_bin\" (then open a new terminal)"
        fi
    done

    if [[ "$IS_PLUGIN_ROOT" == "true" ]]; then
        print_info "Skill npm dependencies (browser, mcp, markdown-viewer): handled by rig-init --deps"
        return 0
    fi

    # Non-plugin roots: skill npm dependencies are installed next to the skills.
    print_info "Installing local npm packages for skills..."
    local skill_dir skill_name
    for skill_dir in "browser/scripts" "mcp/scripts" "markdown-viewer"; do
        [[ -f "$SCRIPT_DIR/$skill_dir/package.json" ]] || continue
        skill_name="${skill_dir%%/*}"
        print_info "Installing $skill_name dependencies..."
        local npm_cmd=(npm install --no-audit --no-fund)
        [[ -f "$SCRIPT_DIR/$skill_dir/package-lock.json" ]] && npm_cmd=(npm ci --no-audit --no-fund)
        if (cd "$SCRIPT_DIR/$skill_dir" && "${npm_cmd[@]}"); then
            print_success "$skill_name dependencies installed"
            track_success "optional" "$skill_name npm deps"
        else
            track_failure "optional" "$skill_name npm deps" "npm install failed"
        fi
    done
}

# Setup Python virtual environment
setup_python_env() {
    print_header "Setting Up Python Environment"

    if [[ "$IS_PLUGIN_ROOT" == "true" ]]; then
        print_info "Python venv: handled by rig-init --deps (rig-python builds ~/.claude/rig/venv)"
        return 0
    fi

    # Track successful and failed installations
    local successful_skills=()
    local failed_skills=()

    # Check Python
    if command_exists python3; then
        PYTHON_VERSION=$(python3 --version)
        PYTHON_PATH=$(which python3)
        print_success "Python3 found ($PYTHON_VERSION)"

        # Detect UV-managed Python — warn but don't exit (create_venv handles fallback)
        if [[ "$PYTHON_PATH" == *"/.local/share/uv/"* ]]; then
            print_info "UV-managed Python detected (venv creation will use uv if needed)"
        fi
    else
        print_error "Python3 not found. Please install Python 3.7+"
        track_failure "critical" "Python" "python3 not found"
        return 1
    fi

    # Create virtual environment (or recreate if corrupted)
    create_venv() {
        # Try normal venv creation first
        if python3 -m venv "$VENV_DIR" 2>/dev/null; then
            return 0
        fi

        # Try uv venv if available (handles uv-managed Python where python3 -m venv breaks)
        if command_exists uv; then
            print_warning "Standard venv creation failed, trying uv venv..."
            if uv venv "$VENV_DIR" 2>/dev/null; then
                # uv venv doesn't include pip — bootstrap it
                if ! curl -sS https://bootstrap.pypa.io/get-pip.py | "$VENV_DIR/bin/python3" 2>/dev/null; then
                    print_warning "Could not bootstrap pip via get-pip.py, trying uv pip..."
                    if ! uv pip install pip --python "$VENV_DIR/bin/python3" 2>/dev/null; then
                        print_error "Failed to install pip in uv venv"
                        rm -rf "$VENV_DIR"
                        return 1
                    fi
                fi
                return 0
            fi
        fi

        # If ensurepip fails (common on macOS), create without pip and bootstrap manually
        print_warning "Standard venv creation failed, trying without ensurepip..."
        if python3 -m venv --without-pip "$VENV_DIR" 2>/dev/null; then
            # Verify the venv Python works (uv-managed Python may create broken venvs)
            if ! "$VENV_DIR/bin/python3" -c "import sys" 2>/dev/null; then
                print_warning "Venv Python is broken (cannot import stdlib), skipping..."
                rm -rf "$VENV_DIR"
                return 1
            fi
            # Bootstrap pip manually with error handling
            source "$VENV_DIR/bin/activate"
            if ! curl -sS https://bootstrap.pypa.io/get-pip.py | python3; then
                print_error "Failed to bootstrap pip (network issue or get-pip.py failed)"
                deactivate
                rm -rf "$VENV_DIR"
                return 1
            fi
            deactivate
            return 0
        fi

        return 1
    }

    if [ -d "$VENV_DIR" ]; then
        # Verify venv is valid by checking for activate script AND python executable
        if [ -f "$VENV_DIR/bin/activate" ] && [ -x "$VENV_DIR/bin/python3" ]; then
            print_success "Virtual environment already exists at $VENV_DIR"
        else
            print_warning "Virtual environment is corrupted (missing activate or python3). Recreating..."
            rm -rf "$VENV_DIR"
            if create_venv; then
                print_success "Virtual environment recreated"
            else
                print_error "Failed to create virtual environment"
                exit 1
            fi
        fi
    else
        print_info "Creating virtual environment at $VENV_DIR..."
        if create_venv; then
            print_success "Virtual environment created"
        else
            print_error "Failed to create virtual environment"
            exit 1
        fi
    fi

    # Activate and install packages
    print_info "Activating virtual environment..."
    source "$VENV_DIR/bin/activate"

    # Create log directory
    local LOG_DIR="$VENV_DIR/logs"
    mkdir -p "$LOG_DIR"

    # Upgrade pip with logging (use --prefer-binary)
    print_info "Upgrading pip..."
    if pip install --upgrade pip --prefer-binary 2>&1 | tee "$LOG_DIR/pip-upgrade.log" | tail -n 3; then
        print_success "pip upgraded successfully"
    else
        print_warning "pip upgrade failed (continuing anyway)"
        print_info "See log: $LOG_DIR/pip-upgrade.log"
    fi

    # Install dependencies from all skills' requirements.txt files
    print_info "Installing Python dependencies from all skills..."

    local installed_count=0
    for skill_dir in "$SCRIPT_DIR"/*; do
        if [ -d "$skill_dir" ]; then
            skill_name=$(basename "$skill_dir")

            # Skip .venv and document-skills
            if [ "$skill_name" == ".venv" ] || [ "$skill_name" == "document-skills" ]; then
                continue
            fi

            # Install main requirements.txt with wheel-first approach
            if [ -f "$skill_dir/scripts/requirements.txt" ]; then
                local SKILL_LOG="$LOG_DIR/install-${skill_name}.log"

                print_info "Installing $skill_name dependencies..."

                # Read requirements and install one-by-one for granular tracking
                local pkg_success=0
                local pkg_fail=0
                while IFS= read -r line || [[ -n "$line" ]]; do
                    # Skip comments and empty lines
                    [[ "$line" =~ ^#.*$ ]] && continue
                    [[ -z "${line// }" ]] && continue

                    # Strip inline comments (e.g., "package>=1.0  # comment" -> "package>=1.0")
                    line="${line%%#*}"
                    line="${line%"${line##*[![:space:]]}"}"  # trim trailing whitespace
                    [[ -z "$line" ]] && continue

                    if try_pip_install "$line" "$SKILL_LOG"; then
                        pkg_success=$((pkg_success + 1))
                    else
                        pkg_fail=$((pkg_fail + 1))
                        track_failure "optional" "$skill_name:$line" "Package install failed"
                        FAILED_PIP+=("$line")
                    fi
                done < "$skill_dir/scripts/requirements.txt"

                if [[ $pkg_fail -eq 0 ]]; then
                    print_success "$skill_name: all $pkg_success packages installed"
                    track_success "optional" "$skill_name"
                    successful_skills+=("$skill_name")
                    installed_count=$((installed_count + 1))
                else
                    print_warning "$skill_name: $pkg_success installed, $pkg_fail failed"
                    failed_skills+=("$skill_name")
                fi
            fi

            # Install test requirements.txt
            if [ -f "$skill_dir/scripts/tests/requirements.txt" ]; then
                local SKILL_TEST_LOG="$LOG_DIR/install-${skill_name}-tests.log"

                print_info "Installing $skill_name test dependencies..."

                if pip install -r "$skill_dir/scripts/tests/requirements.txt" --prefer-binary 2>&1 | tee "$SKILL_TEST_LOG"; then
                    print_success "$skill_name test dependencies installed successfully"
                else
                    print_warning "$skill_name test dependencies failed to install"
                    # Don't fail installation if test deps fail (less critical)
                fi
            fi
        fi
    done

    # Install scripts/ requirements (contains pyyaml for scan_skills.py)
    local SCRIPTS_REQ="$SCRIPT_DIR/../scripts/requirements.txt"
    if [ -f "$SCRIPTS_REQ" ]; then
        local SCRIPTS_LOG="$LOG_DIR/install-scripts.log"
        print_info "Installing scripts/ dependencies..."

        local pkg_success=0
        local pkg_fail=0
        while IFS= read -r line || [[ -n "$line" ]]; do
            [[ "$line" =~ ^#.*$ ]] && continue
            [[ -z "${line// }" ]] && continue
            line="${line%%#*}"
            line="${line%"${line##*[![:space:]]}"}"
            [[ -z "$line" ]] && continue

            if try_pip_install "$line" "$SCRIPTS_LOG"; then
                pkg_success=$((pkg_success + 1))
            else
                pkg_fail=$((pkg_fail + 1))
                track_failure "optional" "scripts:$line" "Package install failed"
                FAILED_PIP+=("$line")
            fi
        done < "$SCRIPTS_REQ"

        if [[ $pkg_fail -eq 0 ]]; then
            print_success "scripts/: all $pkg_success packages installed"
            track_success "optional" "scripts"
        else
            print_warning "scripts/: $pkg_success installed, $pkg_fail failed"
        fi
    fi

    # Print installation summary (brief - final report comes later)
    print_header "Python Dependencies Installation Summary"

    if [ ${#successful_skills[@]} -gt 0 ]; then
        print_success "Successfully installed ${#successful_skills[@]} skill(s)"
    fi

    if [ ${#failed_skills[@]} -gt 0 ]; then
        print_warning "${#failed_skills[@]} skill(s) had package failures (see final report)"
        # Don't exit 1 - track failures instead and continue
    elif [ ${#successful_skills[@]} -eq 0 ]; then
        print_warning "No skill requirements.txt files found"
    else
        print_success "All Python dependencies installed successfully"
    fi

    deactivate
}

# Verify installations
verify_installations() {
    print_header "Verifying Installations"
    hash -r 2>/dev/null || true

    # FFmpeg
    if command_exists ffmpeg; then
        print_success "FFmpeg is available"
    else
        print_warning "FFmpeg is not available"
    fi

    # ImageMagick (check both magick and convert - older versions use convert)
    if command_exists magick || command_exists convert; then
        print_success "ImageMagick is available"
    else
        print_warning "ImageMagick is not available"
    fi

    # Node.js & npm
    if command_exists node; then
        print_success "Node.js is available"
    else
        print_warning "Node.js is not available"
    fi

    if command_exists npm; then
        print_success "npm is available"
    else
        print_warning "npm is not available"
    fi

    # pnpm and repomix: checked right after their install (install_node_deps), with a PATH hint when needed.

    # Check Python packages (non-plugin roots; plugin roots use rig-python)
    if [[ "$IS_PLUGIN_ROOT" != "true" ]] && [ -d "$VENV_DIR" ]; then
        source "$VENV_DIR/bin/activate"
        if python -c "import google.genai" 2>/dev/null; then
            print_success "google-genai Python package is available"
        else
            print_warning "google-genai Python package is not available"
        fi
        deactivate
    fi
}

# ============================================================================
# Final Report Functions
# ============================================================================

generate_remediation_commands() {
    local has_sudo_skipped=false
    local has_python_failed=false

    # Check if we have sudo-skipped packages
    if [[ ${#SKIPPED_SUDO[@]} -gt 0 ]]; then
        has_sudo_skipped=true
    fi

    # Check if we have Python package failures
    if [[ ${#FAILED_PIP[@]} -gt 0 ]]; then
        has_python_failed=true
    fi

    if [[ "$has_sudo_skipped" == "false" ]] && [[ "$has_python_failed" == "false" ]]; then
        return 0
    fi

    echo ""
    echo -e "${BLUE}---------------------------------------------------${NC}"
    echo -e "${BLUE}Manual Installation Commands:${NC}"
    echo -e "${BLUE}---------------------------------------------------${NC}"
    echo ""

    if [[ "$has_sudo_skipped" == "true" ]]; then
        echo "# System packages (requires root/sudo):"
        case "$DISTRO" in
            alpine)
                echo "apk update"
                for item in "${SKIPPED_SUDO[@]}"; do
                    local pkg="${item%%:*}"
                    case "$pkg" in
                        FFmpeg) echo "apk add ffmpeg" ;;
                        ImageMagick) echo "apk add imagemagick" ;;
                        *) echo "# $pkg: see documentation" ;;
                    esac
                done
                ;;
            arch)
                echo "sudo pacman -Sy"
                for item in "${SKIPPED_SUDO[@]}"; do
                    local pkg="${item%%:*}"
                    case "$pkg" in
                        FFmpeg) echo "sudo pacman -S --noconfirm ffmpeg" ;;
                        ImageMagick) echo "sudo pacman -S --noconfirm imagemagick" ;;
                        *) echo "# $pkg: see documentation" ;;
                    esac
                done
                ;;
            debian)
                echo "sudo apt-get update"
                for item in "${SKIPPED_SUDO[@]}"; do
                    local pkg="${item%%:*}"
                    case "$pkg" in
                        FFmpeg) echo "sudo apt-get install -y ffmpeg" ;;
                        ImageMagick) echo "sudo apt-get install -y imagemagick" ;;
                        *) echo "# $pkg: see documentation" ;;
                    esac
                done
                ;;
            redhat)
                echo "sudo dnf check-update"
                for item in "${SKIPPED_SUDO[@]}"; do
                    local pkg="${item%%:*}"
                    case "$pkg" in
                        FFmpeg) echo "sudo dnf install -y ffmpeg" ;;
                        ImageMagick) echo "sudo dnf install -y ImageMagick" ;;
                        *) echo "# $pkg: see documentation" ;;
                    esac
                done
                ;;
            *)
                echo "# Unknown distro - install packages manually"
                for item in "${SKIPPED_SUDO[@]}"; do
                    local pkg="${item%%:*}"
                    echo "# $pkg: see documentation"
                done
                ;;
        esac
        echo ""
    fi

    if [[ "$has_python_failed" == "true" ]]; then
        echo "# Python packages (may require build tools):"
        case "$DISTRO" in
            alpine)
                echo "apk add build-base python3-dev jpeg-dev zlib-dev"
                ;;
            arch)
                echo "sudo pacman -S --noconfirm base-devel python libjpeg-turbo zlib"
                ;;
            debian)
                echo "sudo apt-get install -y gcc python3-dev libjpeg-dev zlib1g-dev"
                ;;
            redhat)
                echo "sudo dnf install -y gcc python3-devel libjpeg-devel zlib-devel"
                ;;
            *)
                if [[ "$OS" == "macos" ]]; then
                    echo "xcode-select --install"
                    echo "brew install jpeg libpng"
                else
                    echo "# Install gcc, python3-dev, and image libraries for your distro"
                fi
                ;;
        esac
        echo "source $VENV_DIR/bin/activate"

        for pkg in "${FAILED_PIP[@]}"; do
            echo "pip install $pkg"
        done
        echo ""
    fi
}

print_final_report() {
    echo ""
    echo -e "${BLUE}===================================================${NC}"
    echo -e "${BLUE}           Installation Report${NC}"
    echo -e "${BLUE}===================================================${NC}"
    echo ""

    # Installed section
    local installed_count=$((${#INSTALLED_CRITICAL[@]} + ${#INSTALLED_OPTIONAL[@]}))
    if [[ $installed_count -gt 0 ]]; then
        echo -e "${GREEN}Installed ($installed_count):${NC}"
        for item in "${INSTALLED_CRITICAL[@]}"; do
            echo -e "  ${GREEN}✓${NC} $item"
        done
        for item in "${INSTALLED_OPTIONAL[@]}"; do
            echo -e "  ${GREEN}✓${NC} $item"
        done
        echo ""
    fi

    # Warnings section (installed but needs attention)
    if [[ ${#WARNINGS[@]} -gt 0 ]]; then
        echo -e "${YELLOW}Warnings (${#WARNINGS[@]}):${NC}"
        for item in "${WARNINGS[@]}"; do
            echo -e "  ${YELLOW}~${NC} $item"
        done
        echo ""
    fi

    # Skipped section
    if [[ ${#SKIPPED_SUDO[@]} -gt 0 ]]; then
        echo -e "${YELLOW}Skipped (${#SKIPPED_SUDO[@]}):${NC}"
        for item in "${SKIPPED_SUDO[@]}"; do
            local name="${item%%:*}"
            local reason="${item#*:}"
            echo -e "  ${YELLOW}~${NC} $name (${reason# })"
        done
        echo ""
    fi

    # Failed sections
    if [[ ${#FAILED_CRITICAL[@]} -gt 0 ]]; then
        echo -e "${RED}Failed, critical (${#FAILED_CRITICAL[@]}):${NC}"
        for item in "${FAILED_CRITICAL[@]}"; do
            local name="${item%%:*}"
            local reason="${item#*:}"
            echo -e "  ${RED}x${NC} $name (${reason# })"
        done
        echo ""
    fi
    if [[ ${#FAILED_OPTIONAL[@]} -gt 0 ]]; then
        echo -e "${RED}Failed, optional (${#FAILED_OPTIONAL[@]}):${NC}"
        for item in "${FAILED_OPTIONAL[@]}"; do
            local name="${item%%:*}"
            local reason="${item#*:}"
            echo -e "  ${RED}!${NC} $name (${reason# })"
        done
        echo ""
    fi

    # Remediation commands
    generate_remediation_commands

    # Exit status line
    echo -e "${BLUE}===================================================${NC}"
    case $FINAL_EXIT_CODE in
        0) echo -e " ${GREEN}Exit: 0 (success)${NC}" ;;
        1) echo -e " ${RED}Exit: 1 (failed - critical dependencies missing)${NC}" ;;
        2) echo -e " ${YELLOW}Exit: 2 (partial - some optional deps failed)${NC}" ;;
    esac
    echo -e "${BLUE}===================================================${NC}"
    echo ""
}

# Escape string for JSON (handle all special chars)
json_escape() {
    printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' ' | tr '\r' ' ' | tr '\t' ' '
}

# JSON array of the given strings ("[]" when none)
json_array() {
    local out="[" first=true item
    for item in "$@"; do
        if [[ "$first" == "true" ]]; then first=false; else out+=","; fi
        out+="\"$(json_escape "$item")\""
    done
    printf '%s]' "$out"
}

# Write structured error summary for CLI to parse
write_error_summary() {
    # Write to a file that CLI can read
    local summary_file="$STATE_DIR/.install-error-summary.json"

    # Only write if there are failures; drop a stale summary from an earlier run otherwise.
    if [[ $FINAL_EXIT_CODE -eq 0 ]]; then
        rm -f "$summary_file"
        return 0
    fi

    # Build JSON arrays carefully for bash compatibility
    local critical_json optional_json skipped_json warnings_json
    critical_json=$(json_array "${FAILED_CRITICAL[@]}")
    warnings_json=$(json_array "${WARNINGS[@]}")
    optional_json="[]"
    skipped_json="[]"

    if [[ ${#FAILED_OPTIONAL[@]} -gt 0 ]]; then
        optional_json="["
        local first=true
        for item in "${FAILED_OPTIONAL[@]}"; do
            if [[ "$first" == "true" ]]; then
                first=false
            else
                optional_json+=","
            fi
            optional_json+="\"$(json_escape "$item")\""
        done
        optional_json+="]"
    fi

    if [[ ${#SKIPPED_SUDO[@]} -gt 0 ]]; then
        skipped_json="["
        local first=true
        for item in "${SKIPPED_SUDO[@]}"; do
            if [[ "$first" == "true" ]]; then
                first=false
            else
                skipped_json+=","
            fi
            skipped_json+="\"$(json_escape "$item")\""
        done
        skipped_json+="]"
    fi

    # Generate distro-specific remediation commands
    local sudo_pkg_cmd build_tools_cmd
    case "$DISTRO" in
        alpine)
            sudo_pkg_cmd="apk add ffmpeg imagemagick"
            build_tools_cmd="apk add build-base python3-dev jpeg-dev zlib-dev"
            ;;
        arch)
            sudo_pkg_cmd="sudo pacman -S --noconfirm ffmpeg imagemagick"
            build_tools_cmd="sudo pacman -S --noconfirm base-devel python libjpeg-turbo zlib"
            ;;
        debian)
            sudo_pkg_cmd="sudo apt-get install -y ffmpeg imagemagick"
            build_tools_cmd="sudo apt-get install -y gcc python3-dev libjpeg-dev zlib1g-dev"
            ;;
        redhat)
            sudo_pkg_cmd="sudo dnf install -y ffmpeg ImageMagick"
            build_tools_cmd="sudo dnf install -y gcc python3-devel libjpeg-devel zlib-devel"
            ;;
        *)
            if [[ "$OS" == "macos" ]]; then
                sudo_pkg_cmd="brew install ffmpeg imagemagick"
                build_tools_cmd="xcode-select --install && brew install jpeg libpng"
            else
                sudo_pkg_cmd="# Install ffmpeg and imagemagick for your distro"
                build_tools_cmd="# Install gcc, python3-dev, and image libraries for your distro"
            fi
            ;;
    esac

    # Only the remediation that applies to what failed
    local remediation_json="" sep=""
    if [[ ${#SKIPPED_SUDO[@]} -gt 0 ]]; then
        remediation_json+="$sep
    \"sudo_packages\": \"$(json_escape "$sudo_pkg_cmd")\""
        sep=","
    fi
    if [[ ${#FAILED_PIP[@]} -gt 0 ]]; then
        remediation_json+="$sep
    \"build_tools\": \"$(json_escape "$build_tools_cmd")\",
    \"pip_retry\": \"$(json_escape "source $VENV_DIR/bin/activate && pip install <package>")\""
    fi

    cat > "$summary_file" << EOF
{
  "exit_code": $FINAL_EXIT_CODE,
  "timestamp": "$(date -Iseconds 2>/dev/null || date -u +%Y-%m-%dT%H:%M:%SZ)",
  "distro": "$DISTRO",
  "critical_failures": $critical_json,
  "optional_failures": $optional_json,
  "warnings": $warnings_json,
  "skipped": $skipped_json,
  "remediation": {$remediation_json
  }
}
EOF

    print_info "Error summary written to: $summary_file"
}

# Print usage instructions (now just brief tips)
print_usage() {
    if [[ "$IS_PLUGIN_ROOT" != "true" ]] && [[ -x "$VENV_DIR/bin/python3" ]]; then
        echo -e "${GREEN}To use the Python virtual environment:${NC}"
        echo -e "  source $VENV_DIR/bin/activate"
        echo ""
    fi
    if [[ ${#WARNINGS[@]} -gt 0 ]]; then
        echo -e "${YELLOW}After fixing PATH, open a new terminal so it takes effect.${NC}"
        echo ""
    fi
    echo -e "${BLUE}For more information, see:${NC}"
    echo -e "  $SCRIPT_DIR/INSTALLATION.md"
    echo ""
}

# Main installation flow
main() {
    echo ""  # Just add spacing, don't clear terminal
    print_header "Claude Code Skills Installation"
    print_info "OS: $OS"
    if [[ "$OS" == "linux" ]] || [[ "$OS" == "wsl" ]]; then
        print_info "Distro: $DISTRO"
    fi
    if [[ "$OS" == "wsl" ]]; then
        print_info "Environment: Windows Subsystem for Linux"
    fi
    print_info "Script directory: $SCRIPT_DIR"
    if [[ "$WITH_SUDO" == "true" ]]; then
        print_info "Mode: with sudo (--with-sudo)"
    else
        print_info "Mode: without sudo (system packages will be skipped)"
    fi
    if [[ "$RESUME_MODE" == "true" ]]; then
        print_info "Mode: resuming previous installation"
    fi
    echo ""

    # Handle unsupported OS
    if [[ "$OS" == "unknown" ]]; then
        print_error "Unsupported operating system"
        exit 1
    fi

    # Warn about limited Windows shell support
    if [[ "$OS" == "msys" ]] || [[ "$OS" == "cygwin" ]]; then
        print_warning "Running in Windows shell environment ($OS)"
        print_warning "Limited functionality - system packages cannot be installed"
        print_info "For full support, consider using WSL (Windows Subsystem for Linux)"
        print_info "Continuing with Python environment setup only..."
        echo ""
    fi

    # Confirm installation (skip if --yes flag or NON_INTERACTIVE env is set)
    if [[ "$SKIP_CONFIRM" == "false" ]]; then
        local what="system packages, global npm tools, skill npm dependencies and the Python venv"
        [[ "$IS_PLUGIN_ROOT" == "true" ]] && what="system packages (ffmpeg, imagemagick) and global npm tools (pnpm, repomix)"
        read -p "This will install $what. Continue? (y/N) " -n 1 -r
        echo
        if [[ ! $REPLY =~ ^[Yy]$ ]]; then
            print_warning "Installation cancelled"
            exit 0
        fi
    else
        print_info "Auto-confirming installation (--yes flag or NON_INTERACTIVE mode)"
    fi

    # Initialize state tracking
    init_state

    # Phase 1: System deps
    if phase_done "system_deps"; then
        print_success "System deps: already processed (resume)"
    else
        update_phase "system_deps" "running"
        check_package_manager
        install_system_deps
        update_phase "system_deps" "done"
    fi

    # Phase 2: Node deps
    if phase_done "node_deps"; then
        print_success "Node deps: already installed (resume)"
    else
        update_phase "node_deps" "running"
        install_node_deps
        update_phase "node_deps" "done"
    fi

    # Phase 3: Python env
    if phase_done "python_env"; then
        print_success "Python env: already set up (resume)"
    else
        update_phase "python_env" "running"
        setup_python_env
        update_phase "python_env" "done"
    fi

    # Phase 4: Verify
    update_phase "verify" "running"
    verify_installations
    update_phase "verify" "done"

    # Print final report with all tracking info
    print_final_report
    print_usage

    # Write error summary for CLI to parse
    write_error_summary

    # Clean state on complete success
    if [[ "$FINAL_EXIT_CODE" -eq 0 ]]; then
        clean_state
    fi

    exit $FINAL_EXIT_CODE
}

# Run main function
main
