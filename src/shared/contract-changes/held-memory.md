A process share and a tied machine may carry `heldBytes`, the memory their programs hold by the kernel's own count, graphics and compressed memory included; `residentBytes` keeps its meaning beside it.
A run that left its line may carry `peakFootprint: true`, which says its `peakBytes` is that count rather than summed resident memory.
An older reader ignores both and shows resident memory, or a peak it reads as resident; an older sender leaves both absent.
