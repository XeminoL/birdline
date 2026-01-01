# Birdline

Was it in? Film a badminton rally from behind the back line, tap the four corners of the court, and Birdline follows the shuttle, works out where it came down, and tells you in, out, or too close to call.

![The court turning in 3D with the shuttle's flights drawn over it](gallery/turn.gif)

A shuttle slows down hard in the air, so it never flies in a neat arc. Birdline fits each flight with gravity and air drag, then carries it on past the last frame the camera caught.

![Side view of a rally: the phone sees most of the flight and the last part is worked out](gallery/side.svg)

Try it at https://xeminol.github.io/birdline/. It all runs in your browser, and the video stays on your computer. To run it yourself you only need Node:

```
npm start
```

then open http://localhost:8080.

The test clips come from [RacketVision](https://huggingface.co/datasets/linfeng302/RacketVision) (MIT).