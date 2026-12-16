# Custom file tools

Add commands such as **Open in Typora** to the context menu of files in chat and file views. Tools are configured per environment in `<t3-home>/userdata/settings.json` (`~/.t3/userdata/settings.json` by default). No settings UI is needed; T3 Code reads the file when it changes.

```json
{
  "customFileTools": [
    {
      "id": "typora",
      "label": "Open in Typora",
      "command": "typora"
    }
  ]
}
```

- `id` identifies the tool within the file.
- `label` is the menu text.
- `command` is the executable to start, without a shell. Use a full path when it is not on `PATH`, for example `C:\\Program Files\\Typora\\Typora.exe` on Windows or `/Applications/Typora.app/Contents/MacOS/Typora` on macOS.
- `args` is optional. Use `{path}` where the file path belongs. With no `args`, or when no argument contains `{path}`, T3 Code appends the file path as the last argument.

On macOS, Typora can also be opened through Launch Services:

```json
{
  "customFileTools": [
    {
      "id": "typora",
      "label": "Open in Typora",
      "command": "open",
      "args": ["-a", "Typora", "{path}"]
    }
  ]
}
```

The command runs on the environment's machine and needs a desktop session there. Tools are offered when T3 Code opens files on that machine directly, not when it hands a remote editor link to another device.
