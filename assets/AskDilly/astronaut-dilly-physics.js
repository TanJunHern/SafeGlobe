/**
 * Astronaut Dilly v3 - Living Zero-G Mascot & "Ask Dilly" Trigger
 * Features:
 * 1. Zero-G Float with idle blinking, gentle sine-wave bobbing, and thruster pulse
 * 2. Border & UI Element collision bouncing (bounces off viewport edges AND floating UI cards)
 * 3. Pointer Drag & Fling physics with momentum damping
 * 4. Click detection (< 6px drag) to open the "Ask Dilly" chat modal
 */
(function initAstronautDilly() {
  const container = document.getElementById('astronaut-dilly');
  if (!container) return;

  const layers = {
    neutral: container.querySelector('#face-neutral'),
    eyesOpen: container.querySelector('#eyes-open'),
    eyesBlink: container.querySelector('#eyes-blink'),
    concerned: container.querySelector('#face-concerned'),
    focused: container.querySelector('#face-focused'),
    happy: container.querySelector('#face-happy'),
    wingsDown: container.querySelector('#wings-down'),
    wingsUp: container.querySelector('#wings-up'),
    thrusters: container.querySelector('#dilly-thrusters'),
  };

  const CRUISE_SPEED = 0.55;
  const DAMPING = 0.96;
  const BOUNCE_RESTITUTION = 0.88;
  const SIZE = 72;

  let state = 'FLOAT'; // 'FLOAT' | 'BOUNCE' | 'DRAG' | 'HAPPY'
  let x = window.innerWidth - 430;
  let y = window.innerHeight - 180;
  let vx = -0.45;
  let vy = -0.35;
  let rotation = -4;
  let vr = 0.08;
  let scaleX = 1;
  let scaleY = 1;
  let bobPhase = 0;

  let isDragging = false;
  let isHovered = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let bounceTimeout = null;

  function setExpression(newState) {
    state = newState;

    if (layers.neutral) layers.neutral.style.display = 'none';
    if (layers.concerned) layers.concerned.style.display = 'none';
    if (layers.focused) layers.focused.style.display = 'none';
    if (layers.happy) layers.happy.style.display = 'none';

    if (layers.wingsDown) layers.wingsDown.style.display = 'inline';
    if (layers.wingsUp) layers.wingsUp.style.display = 'none';
    if (layers.thrusters) layers.thrusters.style.opacity = '1';

    switch (newState) {
      case 'BOUNCE':
        if (layers.concerned) layers.concerned.style.display = 'inline';
        clearTimeout(bounceTimeout);
        bounceTimeout = setTimeout(() => {
          if (!isDragging && state === 'BOUNCE') setExpression('FLOAT');
        }, 650);
        break;

      case 'DRAG':
        if (layers.focused) layers.focused.style.display = 'inline';
        if (layers.thrusters) layers.thrusters.style.opacity = '0.35';
        break;

      case 'HAPPY':
        if (layers.happy) layers.happy.style.display = 'inline';
        if (layers.wingsDown) layers.wingsDown.style.display = 'none';
        if (layers.wingsUp) layers.wingsUp.style.display = 'inline';
        break;

      case 'FLOAT':
      default:
        if (layers.neutral) layers.neutral.style.display = 'inline';
        break;
    }
  }

  // 1. Idle Living Blink Loop (every 2.8 - 5.2 seconds during FLOAT)
  function scheduleBlink() {
    const nextBlinkDelay = 2800 + Math.random() * 2400;
    setTimeout(() => {
      if (state === 'FLOAT' && layers.eyesOpen && layers.eyesBlink) {
        layers.eyesOpen.style.display = 'none';
        layers.eyesBlink.style.display = 'inline';
        setTimeout(() => {
          if (layers.eyesOpen && layers.eyesBlink) {
            layers.eyesOpen.style.display = 'inline';
            layers.eyesBlink.style.display = 'none';
          }
        }, 140);
      }
      scheduleBlink();
    }, nextBlinkDelay);
  }

  // Outer viewport & fixed panel borders
  function getSafeBounds() {
    const leftRail = document.querySelector('nav.rail, aside.watch')?.getBoundingClientRect().right || 64;
    const topHeader = document.querySelector('header.topbar')?.getBoundingClientRect().bottom || 58;
    const rightDrawer = document.querySelector('.drawer.open')?.getBoundingClientRect().left || (window.innerWidth - 8);
    const bottomTicker = document.getElementById('ticker')?.getBoundingClientRect().top || (window.innerHeight - 56);

    return {
      left: leftRail + 8,
      top: topHeader + 8,
      right: Math.max(leftRail + 120, rightDrawer - SIZE - 8),
      bottom: Math.max(topHeader + 120, bottomTicker - SIZE - 8),
    };
  }

  // 2. Gather floating UI cards/panels so Dilly bounces off them too
  function getObstacleRects() {
    const selectors = [
      '.kpis',
      '#map-ctl',
      '#legend',
      '#pond-index-box',
      '#answer:not([hidden])',
      '.demo-flag:not([hidden])'
    ];
    const rects = [];
    document.querySelectorAll(selectors.join(',')).forEach((el) => {
      if (el.id === 'astronaut-dilly' || el.offsetParent === null) return;
      const r = el.getBoundingClientRect();
      if (r.width > 20 && r.height > 20 && r.width < window.innerWidth * 0.85) {
        rects.push(r);
      }
    });
    return rects;
  }

  function lerp(start, end, amt) {
    return start + (end - start) * amt;
  }

  function isOverlayOpen() {
    if (window.innerWidth <= 768) return true;
    const big = document.getElementById('bigview');
    if (big && !big.hidden) return true;
    if (document.querySelector('.drawer.open')) return true;
    if (document.querySelector('.modal:not([hidden])')) return true;
    return false;
  }

  let wasDocked = false;

  function updatePhysics() {
    bobPhase += 0.045;

    if (!isDragging) {
      const docked = isOverlayOpen();
      container.classList.toggle('dilly-docked', docked);
      if (docked) {
        const ticker = document.getElementById('ticker');
        const tickerTop = ticker && ticker.offsetParent !== null ? ticker.getBoundingClientRect().top : (window.innerHeight - 56);
        const dockX = Math.max(16, window.innerWidth - SIZE - 20);
        const dockY = Math.max(72, tickerTop - SIZE - 16);
        x = lerp(x, dockX, 0.16);
        y = lerp(y, dockY, 0.16);
        rotation = lerp(rotation, 0, 0.16);
        vx = 0;
        vy = 0;
        wasDocked = true;
      } else {
        if (wasDocked) {
          wasDocked = false;
          if (Math.hypot(vx, vy) < 0.1) { vx = -0.45; vy = -0.35; }
        }
        if (isHovered) {
          vx *= 0.85;
          vy *= 0.85;
        } else {
          const speed = Math.hypot(vx, vy);
          if (speed > CRUISE_SPEED) {
            vx *= DAMPING;
            vy *= DAMPING;
          } else if (speed < CRUISE_SPEED * 0.6) {
            const angle = Math.atan2(vy || 0.3, vx || 0.4);
            vx = lerp(vx, Math.cos(angle) * CRUISE_SPEED, 0.03);
            vy = lerp(vy, Math.sin(angle) * CRUISE_SPEED, 0.03);
          }
        }

        x += vx;
        y += vy;
        rotation += vr;

        if (rotation > 12 || rotation < -12) {
          vr = -vr;
        }

        // Outer border collisions
        const bounds = getSafeBounds();
        let hit = false;

        if (x <= bounds.left) {
          x = bounds.left;
          vx = Math.abs(vx) * BOUNCE_RESTITUTION;
          vr = -vr;
          scaleX = 0.82;
          scaleY = 1.18;
          hit = true;
        } else if (x >= bounds.right) {
          x = bounds.right;
          vx = -Math.abs(vx) * BOUNCE_RESTITUTION;
          vr = -vr;
          scaleX = 0.82;
          scaleY = 1.18;
          hit = true;
        }

        if (y <= bounds.top) {
          y = bounds.top;
          vy = Math.abs(vy) * BOUNCE_RESTITUTION;
          scaleX = 1.18;
          scaleY = 0.82;
          hit = true;
        } else if (y >= bounds.bottom) {
          y = bounds.bottom;
          vy = -Math.abs(vy) * BOUNCE_RESTITUTION;
          scaleX = 1.18;
          scaleY = 0.82;
          hit = true;
        }

        // Floating UI card/element AABB collisions
        const obstacles = getObstacleRects();
        for (const rect of obstacles) {
          const overlapX = Math.min(x + SIZE, rect.right) - Math.max(x, rect.left);
          const overlapY = Math.min(y + SIZE, rect.bottom) - Math.max(y, rect.top);

          if (overlapX > 0 && overlapY > 0) {
            if (overlapX < overlapY) {
              // Bounce horizontally off card edge
              if (x + SIZE / 2 < rect.left + rect.width / 2) {
                x = rect.left - SIZE;
                vx = -Math.abs(vx) * BOUNCE_RESTITUTION;
              } else {
                x = rect.right;
                vx = Math.abs(vx) * BOUNCE_RESTITUTION;
              }
              scaleX = 0.84;
              scaleY = 1.16;
            } else {
              // Bounce vertically off card edge
              if (y + SIZE / 2 < rect.top + rect.height / 2) {
                y = rect.top - SIZE;
                vy = -Math.abs(vy) * BOUNCE_RESTITUTION;
              } else {
                y = rect.bottom;
                vy = Math.abs(vy) * BOUNCE_RESTITUTION;
              }
              scaleX = 1.16;
              scaleY = 0.84;
            }
            vr = -vr;
            hit = true;
          }
        }

        if (hit) setExpression('BOUNCE');
      }
    }

    // Subtle zero-G sine-wave hover offset + thruster pulse
    const idleBobY = !isDragging ? Math.sin(bobPhase) * 2.5 : 0;
    if (layers.thrusters && state === 'FLOAT') {
      const pulse = 0.85 + Math.sin(bobPhase * 2.2) * 0.2;
      layers.thrusters.style.transform = `scaleY(${pulse.toFixed(2)})`;
      layers.thrusters.style.transformOrigin = '60px 98px';
    }

    scaleX = lerp(scaleX, 1, 0.16);
    scaleY = lerp(scaleY, 1, 0.16);

    container.style.transform = `translate3d(${x.toFixed(1)}px, ${(y + idleBobY).toFixed(1)}px, 0) rotate(${rotation.toFixed(2)}deg) scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`;

    requestAnimationFrame(updatePhysics);
  }

  // 3 & 4. Pointer Drag, Fling & Click -> Ask Dilly
  container.addEventListener('pointerenter', () => {
    isHovered = true;
    if (!isDragging) setExpression('HAPPY');
  });

  container.addEventListener('pointerleave', () => {
    isHovered = false;
    if (!isDragging) setExpression('FLOAT');
  });

  container.addEventListener('pointerdown', (e) => {
    isDragging = true;
    container.setPointerCapture(e.pointerId);
    container.style.cursor = 'grabbing';
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    vx = 0;
    vy = 0;
    setExpression('DRAG');
  });

  container.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;

    x += dx;
    y += dy;

    vx = dx * 0.45;
    vy = dy * 0.45;
    rotation = Math.max(-22, Math.min(22, dx * 0.8));

    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  });

  container.addEventListener('pointerup', (e) => {
    if (!isDragging) return;
    isDragging = false;
    container.releasePointerCapture(e.pointerId);
    container.style.cursor = 'grab';

    const movedDistance = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);

    if (movedDistance < 6) {
      // 4. Click -> Open "Ask Dilly" Chat
      vx = 0;
      vy = 0;
      setExpression('HAPPY');
      const topAskBtn = document.getElementById('ask-open') || Array.from(document.querySelectorAll('button')).find(
        (btn) => btn.textContent && btn.textContent.includes('Ask Dilly')
      );
      if (topAskBtn) topAskBtn.click();
    } else {
      // 3. Fling -> Drift with captured velocity
      setExpression('FLOAT');
    }
  });


  // Global API for chat integration hooks
  window.AstronautDilly = {
    setExpression,
    flashHappy: function(duration) {
      duration = duration || 2000;
      setExpression('HAPPY');
      setTimeout(function() {
        if (!isDragging && state === 'HAPPY') setExpression('FLOAT');
      }, duration);
    },
    setFocused: function() {
      setExpression('DRAG');
    },
    setFloat: function() {
      setExpression('FLOAT');
    }
  };

  setExpression('FLOAT');
  scheduleBlink();
  requestAnimationFrame(updatePhysics);
})();