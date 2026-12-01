# 64-channel reproducible synthetic fixture

`experiment.zip` and `bundle/` contain the same real generated experiment, including raw RF by explicit choice during fixture generation. Verify/reproduce from the repository root:

```powershell
uv run python -m pamstudio.cli reproduce examples/point_source_64ch/bundle
```

In the desktop app, open a project and choose **File → Import experiment** to inspect the ZIP. The synthetic source is at x = 0 mm, z = 30 mm. DAS and TEA use the same 128 × 128 grid. See [measured metrics](bundle/metrics.json), [method definitions](bundle/METHODS.md), and [file hashes](bundle/manifest.json).
