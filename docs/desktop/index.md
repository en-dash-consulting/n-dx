---
title: n-dx Desktop preview
description: Download the unsigned Apple silicon preview of n-dx Desktop and open it past macOS's warning.
---

<script setup>
// The one place this page names a version. Match the desktop-v<version> release.
const version = '1.0.2'
const dmg = 'n-dx-Desktop-' + version + '-arm64-unsigned.dmg'
const href = 'https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v' + version + '/' + dmg
</script>

# n-dx Desktop preview

::: warning Preview. Unsigned.
Not signed or notarized by Apple, so macOS warns before opening it. Follow
[the steps below](#open-it) once.
:::

n-dx Desktop is an app around the dashboard that `ndx start` serves. This
preview is for Apple silicon Macs and carries its own `ndx`, so it needs
nothing installed.

## Download

<p>
  <a class="vp-button" :href="href"><strong>Download for Apple silicon</strong> (version {{ version }}, <code>.dmg</code>)</a>
</p>

| Mac | Download |
| --- | --- |
| Apple silicon | The button above |
| Intel | Comes with the signed release |

There is no Windows download yet.

### Which Mac do I have?

Choose **Apple menu > About This Mac**. **Chip: Apple** (M1 or later) is Apple
silicon. **Processor: Intel** is Intel.

## Open it

1. Open the `.dmg` and **drag n-dx Desktop to Applications** before you run it.
   The app starts its hub only from there.
2. Open it from Applications. macOS says it cannot verify the app. Close that
   warning.
3. Open **System Settings > Privacy & Security**, scroll to the message about
   n-dx Desktop and choose **Open Anyway**. Enter an administrator password.
   Control-click > Open no longer works on macOS 15 and later.

For developers, the same result from a terminal:

```sh
xattr -dr com.apple.quarantine "/Applications/n-dx Desktop.app"
```

## Verify the download

The release lists `SHA256SUMS.txt`. In the folder with both files:

```sh
shasum -a 256 --check --ignore-missing SHA256SUMS.txt
```

GitHub also attests where each file was built:

```sh
gh attestation verify <file> --repo en-dash-consulting/n-dx
```

For this download, `<file>` is <code>{{ dmg }}</code>.

## Updates

The preview does not update itself. When a new version is out it opens this
page; download it here. The signed release will update itself.

## Limits

- n-dx extensions and a custom `graview.bin` need an `ndx` you installed
  yourself. The `ndx` inside the app runs only what is sealed in it.
- Only Apple silicon on macOS has been tried. Intel Macs, Windows and macOS
  releases before 15 were not tested.
