# clipito-lite

Guía para trabajar en este repositorio: documentos, flujo de trabajo e idioma.

## Documentos

- [README.md](README.md): qué es, funciones, tecnología y uso local.
- [PRD.md](PRD.md) y [PRD.es.md](PRD.es.md): problema, cliente, funciones, costes y riesgos. Si cambia uno, cambia el otro.
- [prototype.html](prototype.html): prototipo de referencia para la interfaz y el movimiento.

## Comandos

Se añaden con la primera issue (Vite, FastAPI y Docker Compose). Plan: [docs/build-plan.md](docs/build-plan.md).

## Cómo se trabaja

Team mode. Rama base `staging`. Una rama y una pull request por issue contra `staging`; las issues de una tanda de [docs/build-plan.md](docs/build-plan.md) se hacen a la vez, cada una en su worktree. Claude fusiona en `staging` con merge commit cuando pasan los tests; la persona fusiona `staging` en `main`. Commits en inglés, conventional commits. Spec, issue y PR en español.

## Reglas de producto

- Una acción principal cada vez; sin cuadrícula de herramientas.
- La interfaz sigue el prototipo: oscura, sencilla, con poco texto.
- Los archivos se editan en el navegador; solo se suben al enviarlos a firmar o, una vez y sin guardarlos, para convertir a PDF los que no lo son.
- La caja de peticiones no puede gastar más de 10 $ en total: 10 peticiones por persona y 500 por app al día.

## Idioma

Interfaz en español e inglés. Documentación del repositorio en español, salvo README y PRD.md en inglés. Respuestas en español. Prosa declarativa y concreta.
