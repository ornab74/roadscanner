for (const button of document.querySelectorAll('button.navbar-toggler[aria-controls]')) {
  const target = document.getElementById(button.getAttribute('aria-controls'));
  if (!target?.classList.contains('navbar-collapse')) continue;
  const setOpen = open => {
    target.classList.toggle('show', open);
    button.setAttribute('aria-expanded', String(open));
  };
  button.addEventListener('click', () => setOpen(!target.classList.contains('show')));
  target.addEventListener('click', event => {
    if (event.target.closest('a')) setOpen(false);
  });
  document.addEventListener('click', event => {
    if (!target.contains(event.target) && !button.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && target.classList.contains('show')) {
      setOpen(false);
      button.focus();
    }
  });
}
