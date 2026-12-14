# Contribuir

Gracias por querer mejorar Clipito Lite. El proyecto usa el [delivery workflow](https://github.com/venturars/delivery-workflow) en team mode.

## Cómo se trabaja

1. **Issue primero.** Cada cambio empieza con una issue que dice qué hay que hacer, qué queda fuera y cómo probarlo.
2. **Rama y pull request.** Una rama `N-tipo-descripcion` por issue y una pull request contra `staging`. `main` solo recibe `staging` por pull request.
3. **Spec, rondas y cierre.** La spec, el plan y las tasks van en la issue. Cada ronda de código y su cierre dejan un comentario en ella.
4. **Pruebas.** El CI pasa las suites de la web, la API y la evaluación, y las pruebas de punta a punta. Una pull request no se fusiona en rojo.
5. **Commits** en inglés con Conventional Commits (`feat:`, `fix:`, `docs:`…). Issues, specs y pull requests en español.

## Arrancar en local

`docker compose up` arranca la web, la API, Ollama y Gotenberg. Los comandos de cada parte están en el [README](README.md#run-locally).

## Reglas de producto

Una acción principal cada vez, poco texto y la interfaz del prototipo. Los archivos de la persona no salen del navegador salvo para lo que el [PRD](PRD.md) dice.
